using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using CoreGrind.Api.Plans;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace CoreGrind.Api.Tests;

public sealed class HubSourceTests
{
    [Theory]
    [InlineData(null, "https://coregrind-hub.selstam.nu/")]
    [InlineData("  ", "https://coregrind-hub.selstam.nu/")]
    [InlineData("http://hub:8080/catalog", "http://hub:8080/catalog/")]
    public void Default_and_overridden_base_addresses(string? setting, string expected)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["COREGRIND_HUB_BASEURL"] = setting }).Build();
        Assert.Equal(expected, HubSource.FromConfiguration(config).Key);
    }

    [Theory]
    [InlineData("/relative")]
    [InlineData("file:///var/hub")]
    [InlineData("https://user@example.com/hub")]
    [InlineData("https://example.com/hub?next=1")]
    public void Base_address_rejects_non_http_or_ambiguous_values(string value)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["COREGRIND_HUB_BASEURL"] = value }).Build();
        Assert.Throws<InvalidOperationException>(() => HubSource.FromConfiguration(config));
    }
}

[Trait("Category", "Postgres")]
public sealed class HubPlanSyncTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string Library = "/api/v1/training-plans";
    private const string PlanId = "10000000-0000-4000-8000-000000000001";
    private const string Endurance = "20000000-0000-4000-8000-000000000001";
    private const string Recovery = "20000000-0000-4000-8000-000000000002";

    [Fact]
    public async Task Activation_requires_the_validated_exact_dependencies_in_local_storage()
    {
        var v1 = Fixture(1);
        var v2 = Fixture(2);
        var response1 = v1.DeepClone();
        response1["workouts"]![0] = v2["workouts"]![0]!.DeepClone(); // A newer version cannot stand in for v1.
        var feed = new List<object> { Event(1, "plan", "published", PlanId, 1),
            Event(2, "plan", "superseded", PlanId, 1), Event(3, "plan", "published", PlanId, 2) };
        var source = $"http://hub.example.invalid/{Guid.NewGuid():N}/";
        long after = -1;
        using var root = database.CreateFactory();
        using var app = Configure(root, source, request =>
        {
            Assert.StartsWith(source, request.AbsoluteUri);
            if (request.AbsolutePath.EndsWith("/changes", StringComparison.Ordinal))
            {
                after = Cursor(request);
                return after == 0 ? Page(3, feed) : Page(after, []);
            }
            return Json(HttpStatusCode.OK, request.AbsolutePath.EndsWith("/1/export", StringComparison.Ordinal) ? response1 : v2);
        });
        using var client = Client(app, "Admin");
        using var anonymous = app.CreateClient();
        using var member = Client(app, "User");
        using (var denied = await anonymous.GetAsync(Library))
            Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        using (var forbidden = await member.PostAsync(Library + "/sync", null))
            Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        using (var missing = await client.GetAsync(Readiness(1)))
            Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);

        await RunSync(client);
        await ExpectReadiness(member, 1, HttpStatusCode.Conflict, "pending");
        await ExpectReadiness(member, 2, HttpStatusCode.OK, "ready");
        Assert.Null(await LastSuccessfulSyncAsync(client));
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        Assert.Equal(2, await db.SharedWorkouts.CountAsync(workout => workout.HubSource == source));
        Assert.False(await db.HubPlanWorkouts.AnyAsync(link => link.Source == source && link.PlanVersion == 1));
        Assert.Equal(3, await db.HubSyncCursors.Where(cursor => cursor.Source == source).Select(cursor => cursor.Sequence).SingleAsync());

        response1 = v1.DeepClone();
        response1["plan"]!["contentHash"] = "sha256:" + new string('0', 64);
        await RunSync(client);
        await ExpectReadiness(member, 1, HttpStatusCode.Conflict, "pending");

        response1 = v1.DeepClone();
        response1["workouts"]![0]!["definition"]!["sequence"]![0]!["durationSeconds"] = 0;
        await RunSync(client);
        Assert.Equal(3, after); // The durable pending revision retries without replaying the feed.
        await ExpectReadiness(member, 1, HttpStatusCode.Conflict, "pending");

        response1 = v1;
        await RunSync(client);
        await ExpectReadiness(member, 1, HttpStatusCode.OK, "ready");
        Assert.Equal(3, await db.SharedWorkouts.CountAsync(workout => workout.HubSource == source));
        Assert.Equal(4, await db.HubPlanWorkouts.CountAsync(link => link.Source == source));
        await RunSync(client);
        Assert.Equal(4, await db.HubPlanWorkouts.CountAsync(link => link.Source == source));

        await db.HubPlanWorkouts.Where(link => link.Source == source && link.PlanVersion == 1 && link.WorkoutVersion == 1 &&
            link.WorkoutId == Guid.Parse(Endurance)).ExecuteDeleteAsync();
        await ExpectReadiness(member, 1, HttpStatusCode.Conflict, "pending");
        await ExpectReadiness(member, 2, HttpStatusCode.OK, "ready");

        using var switched = Configure(root, source.Replace("hub.example.invalid", "other-hub.example.invalid"),
            _ => throw new InvalidOperationException("Readiness must be checked locally."));
        using var switchedClient = Client(switched, "User");
        using var unknown = await switchedClient.GetAsync(Readiness(2));
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        using var switchedAdmin = Client(switched, "Admin");
        Assert.Null(await LastSuccessfulSyncAsync(switchedAdmin));
    }

    [Fact]
    public async Task Hub_410_and_feed_retractions_block_only_affected_revisions()
    {
        var v2 = Fixture(2);
        var source = $"http://hub.example.invalid/{Guid.NewGuid():N}/";
        var reportGone = false;
        var newFeed = false;
        using var root = database.CreateFactory();
        using var app = Configure(root, source, request =>
        {
            if (request.AbsolutePath.EndsWith("/changes", StringComparison.Ordinal))
                return Cursor(request) switch
                {
                    0 => Page(1, [Event(1, "plan", "published", PlanId, 1)]),
                    1 when newFeed => Page(3, [Event(2, "plan", "superseded", PlanId, 1),
                        Event(3, "plan", "published", PlanId, 2)]),
                    3 when newFeed => Page(4, [Event(4, "workout", "retracted", Endurance, 2)]),
                    var position => Page(position, []),
                };
            if (request.AbsolutePath.EndsWith("/1/export", StringComparison.Ordinal) && reportGone)
                return Json(HttpStatusCode.Gone, new
                {
                    code = "plan_dependency_retracted", workoutId = Endurance, workoutVersion = 1,
                });
            return request.AbsolutePath.EndsWith("/1/export", StringComparison.Ordinal)
                ? Json(HttpStatusCode.ServiceUnavailable, new { })
                : Json(HttpStatusCode.OK, v2);
        });
        using var client = Client(app, "Admin");
        await RunSync(client);
        await ExpectReadiness(client, 1, HttpStatusCode.Conflict, "pending");
        reportGone = true;
        await RunSync(client);
        await ExpectReadiness(client, 1, HttpStatusCode.Conflict, "blocked");
        newFeed = true;
        await RunSync(client);
        await ExpectReadiness(client, 2, HttpStatusCode.OK, "ready");
        await RunSync(client);
        await ExpectReadiness(client, 2, HttpStatusCode.Conflict, "blocked");
        await ExpectReadiness(client, 1, HttpStatusCode.Conflict, "blocked");

        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        Assert.NotNull(await db.HubPlanRevisions.Where(plan => plan.Source == source && plan.Version == 2)
            .Select(plan => plan.EntryJson).SingleAsync());
        Assert.Equal(2, await db.HubPlanWorkouts.CountAsync(link => link.Source == source));
    }

    [Fact]
    public async Task An_interrupted_feed_resumes_after_the_last_durable_page()
    {
        var source = $"http://hub.example.invalid/{Guid.NewGuid():N}/";
        var firstPage = Enumerable.Range(1, 99).Select(seq => Event(seq, "workout", "published", Endurance, seq))
            .Append(Event(100, "plan", "published", PlanId, 1)).ToArray();
        var interrupted = true;
        var requests = new List<long>();
        var clock = new AccountClock();
        clock.Advance(TimeSpan.FromTicks(-(clock.GetUtcNow().Ticks % TimeSpan.TicksPerSecond)));
        using var root = database.CreateFactory();
        using var hubApp = Configure(root, source, request =>
        {
            if (IsWorkoutRequest(request)) return WorkoutEntry(request);
            if (!request.AbsolutePath.EndsWith("/changes", StringComparison.Ordinal))
                return Json(HttpStatusCode.OK, Fixture(1));
            var position = Cursor(request);
            requests.Add(position);
            return position == 0 ? Page(100, firstPage)
                : interrupted ? Json(HttpStatusCode.ServiceUnavailable, new { }) : Page(position, []);
        });
        using var app = hubApp.WithWebHostBuilder(builder =>
            builder.ConfigureTestServices(services => services.AddSingleton<TimeProvider>(clock)));
        using var client = Client(app, "Admin");
        using var anonymous = app.CreateClient();
        using var member = Client(app, "User");
        using (var denied = await anonymous.GetAsync(Library + "/sync-status"))
            Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        using (var forbidden = await member.GetAsync(Library + "/sync-status"))
            Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        Assert.Null(await LastSuccessfulSyncAsync(client));
        await RunSync(client, HttpStatusCode.BadGateway);
        Assert.Null(await LastSuccessfulSyncAsync(client));
        await ExpectReadiness(client, 1, HttpStatusCode.Conflict, "pending");
        Assert.Equal(new long[] { 0, 100 }, requests);
        interrupted = false;
        await RunSync(client);
        Assert.Equal(new long[] { 0, 100, 100 }, requests);
        await ExpectReadiness(client, 1, HttpStatusCode.OK, "ready");
        Assert.Equal(clock.GetUtcNow(), await LastSuccessfulSyncAsync(client));

        clock.Advance(TimeSpan.FromMinutes(5));
        await RunSync(client); // An empty feed is still a successful sync.
        var lastSuccessful = clock.GetUtcNow();
        Assert.Equal(lastSuccessful, await LastSuccessfulSyncAsync(client));

        clock.Advance(TimeSpan.FromMinutes(5));
        interrupted = true;
        await RunSync(client, HttpStatusCode.BadGateway);
        Assert.Equal(lastSuccessful, await LastSuccessfulSyncAsync(client));
    }

    [Fact]
    public async Task Published_workouts_sync_into_every_community_library_without_a_plan()
    {
        var feed = new List<object> { Event(1, "workout", "published", Endurance, 1),
            Event(2, "workout", "published", Recovery, 1), Event(3, "workout", "superseded", Endurance, 1),
            Event(4, "workout", "published", Endurance, 2) };
        var source = $"http://hub.example.invalid/{Guid.NewGuid():N}/";
        var recoveryAvailable = false;
        var retracted = false;
        using var root = database.CreateFactory();
        using var app = Configure(root, source, request =>
        {
            if (request.AbsolutePath.EndsWith("/changes", StringComparison.Ordinal))
            {
                var after = Cursor(request);
                return after == 0 ? Page(4, feed)
                    : after == 4 && retracted ? Page(5, [Event(5, "workout", "retracted", Endurance, 2)]) : Page(after, []);
            }
            Assert.True(IsWorkoutRequest(request), request.AbsolutePath);
            return request.AbsolutePath.Contains(Recovery, StringComparison.Ordinal) && !recoveryAvailable
                ? Json(HttpStatusCode.ServiceUnavailable, new { }) : WorkoutEntry(request);
        });
        using var admin = Client(app, "Admin");
        using var rider = Client(app, "User", "hub-library-rider");
        using var otherRider = Client(app, "User", "another-hub-library-rider");

        await RunSync(admin);
        Assert.Null(await LastSuccessfulSyncAsync(admin)); // Recovery is still pending.
        // Community also lists the seeded official workouts; the fixture search keeps this test to Hub workouts.
        const string Community = "/api/v1/library/community?q=fixture";
        var page = await rider.GetFromJsonAsync<JsonElement>(Community);
        Assert.Equal(1, page.GetProperty("total").GetInt32());

        recoveryAvailable = true;
        await RunSync(admin);
        Assert.NotNull(await LastSuccessfulSyncAsync(admin));
        foreach (var client in new[] { rider, otherRider })
        {
            page = await client.GetFromJsonAsync<JsonElement>(Community);
            Assert.Equal(2, page.GetProperty("total").GetInt32());
            var items = page.GetProperty("items").EnumerateArray().ToArray();
            Assert.Equal(["Fixture Endurance 35", "Fixture Recovery 20"], items.Select(item => item.GetProperty("name").GetString()));
            Assert.Equal(Endurance, items[0].GetProperty("id").GetString());
            Assert.True(items[0].GetProperty("readOnly").GetBoolean());
            Assert.Equal(JsonValueKind.Null, items[1].GetProperty("ownedWorkoutId").ValueKind);
            var hub = items[0].GetProperty("hub");
            Assert.Equal(2, hub.GetProperty("version").GetInt32());
            Assert.Equal(2, hub.GetProperty("latestVersion").GetInt32());
            Assert.Equal("CC-BY-SA-4.0", hub.GetProperty("license").GetString());
            Assert.Equal(hub.GetProperty("author").GetString(), items[0].GetProperty("creatorName").GetString());
        }
        // My Library holds only the rider's own workouts and copies.
        Assert.Equal(0, (await rider.GetFromJsonAsync<JsonElement>("/api/v1/library?kind=workout"))
            .GetProperty("total").GetInt32());
        page = await rider.GetFromJsonAsync<JsonElement>(Community + "%20recovery&sort=durationDesc");
        Assert.Equal("Fixture Recovery 20", Assert.Single(page.GetProperty("items").EnumerateArray()).GetProperty("name").GetString());
        page = await rider.GetFromJsonAsync<JsonElement>(Community + "&maxSeconds=1500");
        Assert.Equal("Fixture Recovery 20", Assert.Single(page.GetProperty("items").EnumerateArray()).GetProperty("name").GetString());
        page = await rider.GetFromJsonAsync<JsonElement>(Community + "&sort=durationDesc&offset=1");
        Assert.Equal("Fixture Recovery 20", Assert.Single(page.GetProperty("items").EnumerateArray()).GetProperty("name").GetString());

        const string Detail = "/api/v1/library/community/" + Endurance;
        var latest = await rider.GetFromJsonAsync<JsonElement>(Detail);
        Assert.Equal("Fixture Endurance 35", latest.GetProperty("name").GetString());
        var pinned = await rider.GetFromJsonAsync<JsonElement>(Detail + "?version=1");
        Assert.Equal("Fixture Endurance 30", pinned.GetProperty("name").GetString());
        Assert.Equal(1, pinned.GetProperty("hub").GetProperty("version").GetInt32());
        Assert.Equal(2, pinned.GetProperty("hub").GetProperty("latestVersion").GetInt32());
        using (var missing = await rider.GetAsync(Detail + "?version=9"))
            Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        using (var personal = await rider.GetAsync($"/api/v1/library/{Endurance}"))
            Assert.Equal(HttpStatusCode.NotFound, personal.StatusCode); // Hub workouts are not in My Library.

        retracted = true;
        await RunSync(admin);
        latest = await rider.GetFromJsonAsync<JsonElement>(Detail);
        Assert.Equal(1, latest.GetProperty("hub").GetProperty("version").GetInt32()); // Newest still available.
        var withdrawn = await rider.GetFromJsonAsync<JsonElement>(Detail + "?version=2");
        Assert.True(withdrawn.GetProperty("hub").GetProperty("retracted").GetBoolean());
        Assert.Equal(1, withdrawn.GetProperty("hub").GetProperty("latestVersion").GetInt32());
        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            // Exactly one published revision per Hub workout: the listed one.
            Assert.Equal(2, await db.SharedWorkouts.CountAsync(workout => workout.HubSource == source &&
                workout.UnpublishedAtUtc == null));
        }
        page = await rider.GetFromJsonAsync<JsonElement>(Community);
        Assert.Equal(["Fixture Endurance 30", "Fixture Recovery 20"], page.GetProperty("items").EnumerateArray()
            .Select(item => item.GetProperty("name").GetString()));

        using var alternate = Configure(root, source.Replace("hub.example.invalid", "mirror.example.invalid"), request =>
            request.AbsolutePath.EndsWith("/changes", StringComparison.Ordinal)
                ? (Cursor(request) == 0 ? Page(1, [Event(1, "workout", "published", Endurance, 2)]) : Page(1, []))
                : WorkoutEntry(request));
        using var alternateAdmin = Client(alternate, "Admin");
        using var alternateRider = Client(alternate, "User", "hub-library-rider");
        await RunSync(alternateAdmin);
        var alternatePage = await alternateRider.GetFromJsonAsync<JsonElement>(Community);
        Assert.Equal("Fixture Endurance 35",
            Assert.Single(alternatePage.GetProperty("items").EnumerateArray()).GetProperty("name").GetString());
        var originalDetail = await rider.GetFromJsonAsync<JsonElement>(Detail);
        Assert.Equal(1, originalDetail.GetProperty("hub").GetProperty("version").GetInt32());
        var alternateDetail = await alternateRider.GetFromJsonAsync<JsonElement>(Detail);
        Assert.Equal(2, alternateDetail.GetProperty("hub").GetProperty("version").GetInt32());
    }

    private static bool IsWorkoutRequest(Uri request) =>
        request.AbsolutePath.Contains("/api/v1/workouts/", StringComparison.Ordinal);

    /// <summary>The exact catalog entry for /workouts/{id}/versions/{version}. The content hash excludes the version.</summary>
    private static HttpResponseMessage WorkoutEntry(Uri request)
    {
        var parts = request.AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries);
        var id = parts[^3];
        var version = int.Parse(parts[^1]);
        var entries = new[] { Fixture(1), Fixture(2) }.SelectMany(export => export["workouts"]!.AsArray()).ToArray();
        var entry = (entries.FirstOrDefault(item => (string?)item!["id"] == id && (int)item["version"]! == version)
            ?? entries.First(item => (string?)item!["id"] == id))!.DeepClone();
        entry["version"] = version;
        return Json(HttpStatusCode.OK, entry);
    }

    private static async Task<DateTimeOffset?> LastSuccessfulSyncAsync(HttpClient client)
    {
        var status = await client.GetFromJsonAsync<JsonElement>(Library + "/sync-status");
        return status.GetProperty("lastSuccessfulSyncAtUtc").Deserialize<DateTimeOffset?>();
    }

    internal static async Task RunSync(HttpClient client, HttpStatusCode expected = HttpStatusCode.OK)
    {
        var csrf = await client.GetFromJsonAsync<JsonElement>("/api/v1/account/csrf");
        using var request = new HttpRequestMessage(HttpMethod.Post, Library + "/sync");
        request.Headers.Add("X-CSRF-TOKEN", csrf.GetProperty("token").GetString());
        using var response = await client.SendAsync(request);
        Assert.True(response.StatusCode == expected, $"{response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
    }

    private static async Task ExpectReadiness(HttpClient client, int version, HttpStatusCode httpStatus, string status)
    {
        using var response = await client.GetAsync(Readiness(version));
        Assert.Equal(httpStatus, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(status, body.GetProperty("status").GetString());
        Assert.Equal(httpStatus == HttpStatusCode.OK, body.GetProperty("canActivate").GetBoolean());
    }

    internal static WebApplicationFactory<Program> Configure(AccountFactory root, string source,
        Func<Uri, HttpResponseMessage> respond) => root.WithWebHostBuilder(builder =>
    {
        builder.UseSetting("COREGRIND_HUB_BASEURL", source);
        builder.UseSetting("Logging:LogLevel:Microsoft.AspNetCore.Diagnostics.ExceptionHandlerMiddleware", "Error");
        builder.ConfigureTestServices(services =>
        {
            services.AddAuthentication(options =>
            {
                options.DefaultAuthenticateScheme = "PlanTests";
                options.DefaultChallengeScheme = "PlanTests";
                options.DefaultForbidScheme = "PlanTests";
            }).AddScheme<AuthenticationSchemeOptions, PlanTestAuth>("PlanTests", _ => { });
            services.AddHttpClient("CoreGrindHub").ConfigurePrimaryHttpMessageHandler(() => new StubHub(respond));
        });
    });

    internal static HttpClient Client(WebApplicationFactory<Program> app, string role, string? owner = null)
    {
        var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-Role", role);
        if (owner is not null) client.DefaultRequestHeaders.Add("X-Test-Owner", owner);
        return client;
    }

    private static string Readiness(int version) => $"{Library}/{PlanId}/versions/{version}/activation-readiness";
    internal static JsonNode Fixture(int version) => JsonNode.Parse(File.ReadAllText(Path.Combine(
        AppContext.BaseDirectory, "Fixtures", "HubPlans", $"two-week-calendar-v{version}.export.json")))!;

    internal static long Cursor(Uri request) => long.Parse(
        Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(request.Query)["after"].ToString());

    internal static object Event(long seq, string type, string kind, string id, int version) =>
        new { seq, type, kind, id, version, schemaVersion = type == "plan" ? 1 : 2, requires = Array.Empty<string>() };

    internal static HttpResponseMessage Page(long next, IReadOnlyList<object> items) => Json(HttpStatusCode.OK, new { next, items });
    internal static HttpResponseMessage Json(HttpStatusCode status, object payload) => new(status)
    {
        Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json"),
    };

    private sealed class StubHub(Func<Uri, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(respond(request.RequestUri!));
    }

    private sealed class PlanTestAuth(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger,
        UrlEncoder encoder) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue("X-Test-Role", out var role))
                return Task.FromResult(AuthenticateResult.NoResult());
            var principal = new ClaimsPrincipal(new ClaimsIdentity(
                [new Claim(ClaimTypes.NameIdentifier, Request.Headers["X-Test-Owner"].FirstOrDefault() ?? "hub-plan-test"),
                    new Claim(ClaimTypes.Role, role.ToString())],
                Scheme.Name));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
        }
    }
}
