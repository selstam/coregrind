using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using CoreGrind.Core.Activities;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class StravaDeliveryTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string Integration = "/api/v1/account/integrations/strava";
    private const string Secret = "integration-test-webhook-secret-only";
    private const string ActivityId = "9007199254740993";

    [Fact]
    public async Task Manual_delivery_is_owner_bound_and_survives_processing_then_removes_links_on_revocation()
    {
        using var provider = new StravaStub();
        using var factory = Factory(provider);
        using var owner = factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        using var other = factory.CreateClient();
        var ownerId = await Register(owner);
        await Register(other);
        var path = await SaveRide(owner, ownerId);
        using var crossOwner = await other.GetAsync(path);
        Assert.Equal(HttpStatusCode.NotFound, crossOwner.StatusCode);

        using var noConnection = await owner.PostAsync($"{path}/strava", null);
        Assert.Equal(HttpStatusCode.Conflict, noConnection.StatusCode);
        await Connect(owner);
        Assert.Equal("notSent", (await Status(owner, path)).GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, (await Listed(owner, path)).GetProperty("stravaState").ValueKind);
        Assert.Equal(0, provider.Uploads);

        owner.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        using var csrfRequired = await owner.PostAsync($"{path}/strava", null);
        Assert.Equal(HttpStatusCode.BadRequest, csrfRequired.StatusCode);
        await SetCsrf(owner);

        var submissions = await Task.WhenAll(owner.PostAsync($"{path}/strava", null), owner.PostAsync($"{path}/strava", null));
        foreach (var response in submissions)
        {
            using (response) Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        }
        var delivery = await WaitFor(owner, path, "sent");
        Assert.Equal("sent", (await Listed(owner, path)).GetProperty("stravaState").GetString());
        Assert.Equal($"https://www.strava.com/activities/{ActivityId}", delivery.GetProperty("activityUrl").GetString());
        Assert.Equal(1, provider.Uploads);
        Assert.Equal(1, provider.Refreshes);
        Assert.True(provider.Checks >= 2);
        Assert.DoesNotContain("name=visibility", provider.Multipart);
        Assert.DoesNotContain("name=\"visibility\"", provider.Multipart);
        Assert.Contains("private CoreGrind note", provider.Multipart);
        Assert.Contains("coregrind_source_id", provider.Multipart);
        Assert.Contains("external_id", provider.Multipart);

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var stored = await db.IntegrationConnections.AsNoTracking().SingleAsync(c => c.UserId == ownerId);
        Assert.DoesNotContain("refresh-token", stored.ProtectedRefreshToken);
        var hookPath = $"{Integration}/events/{Secret}";
        using var verify = await other.GetAsync($"{hookPath}?hub.mode=subscribe&hub.verify_token={Secret}&hub.challenge=testing");
        verify.EnsureSuccessStatusCode();
        Assert.Equal("testing", (await verify.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("hub.challenge").GetString());
        using var hook = await other.PostAsJsonAsync(hookPath, new
        {
            object_type = "athlete", aspect_type = "update", owner_id = provider.AthleteId,
            event_time = DateTimeOffset.UtcNow.ToUnixTimeSeconds(), updates = new { authorized = "false" }
        });
        hook.EnsureSuccessStatusCode();
        Assert.False(await db.IntegrationConnections.AnyAsync(c => c.UserId == ownerId));
        var after = await Status(owner, path);
        Assert.Equal("sent", after.GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, after.GetProperty("activityUrl").ValueKind);
    }

    [Fact]
    public async Task A_lost_submission_response_preserves_the_saved_ride_and_never_blindly_resends()
    {
        using var provider = new StravaStub { LoseUploadResponse = true };
        using var factory = Factory(provider);
        using var owner = factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        var ownerId = await Register(owner);
        var path = await SaveRide(owner, ownerId);
        await Connect(owner);

        using var accepted = await owner.PostAsync($"{path}/strava", null);
        Assert.Equal(HttpStatusCode.Accepted, accepted.StatusCode);
        await WaitFor(owner, path, "unconfirmed");
        using var retry = await owner.PostAsync($"{path}/strava", null);
        Assert.Equal(HttpStatusCode.Conflict, retry.StatusCode);
        Assert.Equal(1, provider.Uploads);
        var fit = await owner.GetByteArrayAsync(path.Replace("/deliveries", "/fit", StringComparison.Ordinal));
        using var stream = new MemoryStream(fit);
        Assert.True(new Dynastream.Fit.Decode().CheckIntegrity(stream));
    }

    [Fact]
    public async Task An_existing_virtual_ride_uploads_the_same_fit_as_the_download()
    {
        using var provider = new StravaStub();
        using var factory = Factory(provider);
        using var owner = factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        var ownerId = await Register(owner);
        var path = await SaveRide(owner, ownerId, simulate: true);
        var fitPath = path.Replace("/deliveries", "/fit", StringComparison.Ordinal);
        var originalFit = await owner.GetByteArrayAsync(fitPath);
        await Connect(owner);
        Assert.Equal("notSent", (await Status(owner, path)).GetProperty("state").GetString());

        using var accepted = await owner.PostAsync($"{path}/strava", null);
        Assert.Equal(HttpStatusCode.Accepted, accepted.StatusCode);
        await WaitFor(owner, path, "sent");
        Assert.Equal(1, provider.Uploads);
        Assert.Equal("CoreGrind: Strava upload test", provider.UploadName);
        Assert.Equal(originalFit, provider.Fit);
        Assert.Equal(originalFit, await owner.GetByteArrayAsync(fitPath));

        using var stream = new MemoryStream(provider.Fit);
        var decode = new Dynastream.Fit.Decode();
        Assert.True(decode.CheckIntegrity(stream));
        stream.Position = 0;
        var broadcaster = new Dynastream.Fit.MesgBroadcaster();
        decode.MesgEvent += broadcaster.OnMesg;
        var sessions = new List<Dynastream.Fit.SessionMesg>();
        var records = new List<Dynastream.Fit.RecordMesg>();
        broadcaster.SessionMesgEvent += (_, e) => sessions.Add((Dynastream.Fit.SessionMesg)e.mesg);
        broadcaster.RecordMesgEvent += (_, e) => records.Add((Dynastream.Fit.RecordMesg)e.mesg);
        Assert.True(decode.Read(stream));

        var fixture = ActivityFitTests.Recording(true).Snapshot;
        var session = Assert.Single(sessions);
        Assert.Equal((float)fixture.ActiveSeconds, session.GetTotalTimerTime());
        Assert.Equal(5f, session.GetTotalDistance());
        Assert.Equal(new float?[] { 0f, 10f }, records.Select(record => record.GetSpeed()));
        Assert.All(records, record => Assert.NotNull(record.GetTimestamp()));
        Assert.Contains("coregrind_virtual_source", provider.Multipart);
    }

    [Fact]
    public async Task A_definite_rejection_can_retry_and_mixed_rides_keep_all_sensor_data()
    {
        using var provider = new StravaStub { RejectFirstUpload = true };
        using var factory = Factory(provider);
        using var owner = factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        var ownerId = await Register(owner);
        var path = await SaveRide(owner, ownerId, mixed: true);
        await Connect(owner);

        using var accepted = await owner.PostAsync($"{path}/strava", null);
        Assert.Equal(HttpStatusCode.Accepted, accepted.StatusCode);
        var failed = await WaitFor(owner, path, "failed");
        Assert.Equal("Strava: The timer stopped before the first trackpoint. [redacted] [redacted]",
            failed.GetProperty("failureReason").GetString());
        using var retry = await owner.PostAsync($"{path}/strava", null);
        Assert.Equal(HttpStatusCode.Accepted, retry.StatusCode);
        var sent = await WaitFor(owner, path, "sent");
        Assert.Equal(JsonValueKind.Null, sent.GetProperty("failureReason").ValueKind);
        Assert.Equal(2, provider.Uploads);
        Assert.Equal(await owner.GetByteArrayAsync(path.Replace("/deliveries", "/fit", StringComparison.Ordinal)), provider.Fit);

        using var stream = new MemoryStream(provider.Fit);
        var decode = new Dynastream.Fit.Decode();
        Assert.True(decode.CheckIntegrity(stream));
        stream.Position = 0;
        var broadcaster = new Dynastream.Fit.MesgBroadcaster();
        decode.MesgEvent += broadcaster.OnMesg;
        var records = new List<Dynastream.Fit.RecordMesg>();
        broadcaster.RecordMesgEvent += (_, e) => records.Add((Dynastream.Fit.RecordMesg)e.mesg);
        Assert.True(decode.Read(stream));
        Assert.Contains(records, record => record.GetPower() == 177);
        Assert.Contains(records, record => record.GetSpeed() == 0);
        Assert.Contains(records, record => record.GetSpeed() == 10 && record.GetDistance() == 5);
    }

    [Fact]
    public async Task A_rejected_upload_reports_the_relevant_field_without_exposing_provider_text()
    {
        using var provider = new StravaStub { RejectSubmission = true };
        using var factory = Factory(provider);
        using var owner = factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        var ownerId = await Register(owner);
        var path = await SaveRide(owner, ownerId);
        await Connect(owner);

        using var accepted = await owner.PostAsync($"{path}/strava", null);
        Assert.Equal(HttpStatusCode.Accepted, accepted.StatusCode);
        var failed = await WaitFor(owner, path, "failed");
        Assert.Equal("Strava rejected the indoor trainer setting in the upload.",
            failed.GetProperty("failureReason").GetString());
        Assert.DoesNotContain("private provider text", failed.GetRawText());
        Assert.Equal(0, provider.Checks);
    }

    private WebApplicationFactory<Program> Factory(StravaStub provider) =>
        database.CreateFactory().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("Integrations:Strava:ClientId", "42");
            builder.UseSetting("Integrations:Strava:ClientSecret", "simulation-only");
            builder.UseSetting("Integrations:Strava:CallbackUrl", $"http://localhost{Integration}/callback");
            builder.UseSetting("Integrations:Strava:WebhookSecret", Secret);
            builder.ConfigureServices(services =>
                services.AddHttpClient("StravaClient").ConfigurePrimaryHttpMessageHandler(() => provider));
        });

    private static async Task<string> Register(HttpClient client)
    {
        const string password = "Test passphrase for Strava fixture";
        using var registration = await EmailTests.Post(client, "register",
            new { email = $"{Guid.NewGuid():N}@example.invalid", password, confirmPassword = password });
        registration.EnsureSuccessStatusCode();
        var ownerId = (await registration.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        client.DefaultRequestHeaders.Add("X-CoreGrind-Owner", ownerId);
        await SetCsrf(client);
        return ownerId;
    }

    private static async Task SetCsrf(HttpClient client)
    {
        var csrf = await client.GetFromJsonAsync<JsonElement>("/api/v1/account/csrf");
        client.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        client.DefaultRequestHeaders.Add("X-CSRF-TOKEN", csrf.GetProperty("token").GetString());
    }

    private static async Task Connect(HttpClient client)
    {
        using var start = await client.PostAsync($"{Integration}/connect", null);
        start.EnsureSuccessStatusCode();
        var redirect = new Uri((await start.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("authorizeUrl").GetString()!);
        var state = QueryHelpers.ParseQuery(redirect.Query)["state"].ToString();
        using var callback = await client.GetAsync($"{Integration}/callback?state={Uri.EscapeDataString(state)}&code=test&scope=activity%3Awrite");
        Assert.Equal("/settings/integrations?strava=connected", callback.Headers.Location?.OriginalString);
        using var replay = await client.GetAsync($"{Integration}/callback?state={Uri.EscapeDataString(state)}&code=test&scope=activity%3Awrite");
        Assert.Equal("/settings/integrations?strava=expired", replay.Headers.Location?.OriginalString);
    }

    private static async Task<string> SaveRide(HttpClient client, string owner, bool simulate = false, bool mixed = false)
    {
        var fixture = ActivityFitTests.Recording(true);
        var id = Guid.NewGuid();
        var telemetry = simulate || mixed ? fixture.Telemetry : null;
        if (mixed && telemetry is not null)
        {
            const string meter = "physical-power";
            telemetry = telemetry with
            {
                Sources = [..telemetry.Sources, new(meter, "Test power meter", "physical", ["powerWatts"])],
                Samples = [..telemetry.Samples, telemetry.Samples[^1] with
                {
                    SourceId = meter, PowerWatts = 177, SpeedMetersPerSecond = null
                }]
            };
        }
        var record = fixture with
        {
            Id = id, OwnerId = owner, Name = "Strava upload test", Notes = "private CoreGrind note",
            Snapshot = fixture.Snapshot with { Id = id, OwnerId = owner, Workout = null },
            Telemetry = telemetry
        };
        var activity = $"/api/v1/activities/{id}";
        using var content = new StringContent(ActivityRules.Write(record), Encoding.UTF8, "application/json");
        using var saved = await client.PostAsync($"{activity}/sync", content);
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
        return $"{activity}/deliveries";
    }

    /// <summary>The ride as the rides list shows it; <paramref name="path"/> is its deliveries path.</summary>
    private static async Task<JsonElement> Listed(HttpClient client, string path)
    {
        var id = path.Split('/')[^2];
        var list = await client.GetFromJsonAsync<JsonElement>("/api/v1/activities");
        return list.GetProperty("items").EnumerateArray().Single(item => item.GetProperty("id").GetString() == id);
    }

    private static async Task<JsonElement> Status(HttpClient client, string path)
    {
        var result = await client.GetFromJsonAsync<JsonElement>(path);
        return Assert.Single(result.GetProperty("destinations").EnumerateArray());
    }

    private static async Task<JsonElement> WaitFor(HttpClient client, string path, string state)
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        while (true)
        {
            var delivery = await Status(client, path);
            if (delivery.GetProperty("state").GetString() == state) return delivery;
            Assert.False(deadline.IsCancellationRequested, delivery.GetRawText());
            await Task.Delay(150);
        }
    }

    private sealed class StravaStub : HttpMessageHandler
    {
        private int _uploads;
        private int _checks;
        private int _refreshes;
        public int Uploads => Volatile.Read(ref _uploads);
        public int Checks => Volatile.Read(ref _checks);
        public int Refreshes => Volatile.Read(ref _refreshes);
        public bool LoseUploadResponse { get; init; }
        public bool RejectFirstUpload { get; init; }
        public bool RejectSubmission { get; init; }
        public int AthleteId => LoseUploadResponse ? 124 : RejectFirstUpload ? 125 : RejectSubmission ? 126 : 123;
        public byte[] Fit { get; private set; } = [];
        public string Multipart { get; private set; } = "";
        public string? UploadName { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Assert.Equal("www.strava.com", request.RequestUri!.Host);
            switch (request.RequestUri.AbsolutePath)
            {
                case "/api/v3/oauth/token":
                    var body = await request.Content!.ReadAsStringAsync(ct);
                    var refreshing = body.Contains("grant_type=refresh_token", StringComparison.Ordinal);
                    if (refreshing) Interlocked.Increment(ref _refreshes);
                    return Json(HttpStatusCode.OK, new
                    {
                        access_token = refreshing ? "refreshed-access" : "initial-access",
                        refresh_token = refreshing ? "new-refresh-token" : "initial-refresh-token",
                        expires_at = DateTimeOffset.UtcNow.AddSeconds(refreshing ? 3600 : 20).ToUnixTimeSeconds(),
                        athlete = new { id = AthleteId }, scope = "activity:write"
                    });
                case "/api/v3/uploads":
                    Assert.Equal("refreshed-access", request.Headers.Authorization?.Parameter);
                    Interlocked.Increment(ref _uploads);
                    var parts = Assert.IsType<MultipartFormDataContent>(request.Content);
                    var name = Assert.Single(parts, part => part.Headers.ContentDisposition?.Name?.Trim('"') == "name");
                    UploadName = await name.ReadAsStringAsync(ct);
                    var trainer = Assert.Single(parts, part => part.Headers.ContentDisposition?.Name?.Trim('"') == "trainer");
                    Assert.Equal("1", await trainer.ReadAsStringAsync(ct));
                    var file = Assert.Single(parts, part => part.Headers.ContentType?.MediaType == "application/vnd.ant.fit");
                    Fit = await file.ReadAsByteArrayAsync(ct);
                    Multipart = await parts.ReadAsStringAsync(ct);
                    if (LoseUploadResponse) throw new HttpRequestException("Simulated Strava connection loss after accepting the request.");
                    if (RejectSubmission)
                        return Json(HttpStatusCode.BadRequest, new { message = "private provider text", errors = new[] { new { field = "trainer", code = "invalid" } } });
                    return Json(HttpStatusCode.Created, new { id = 444 });
                case "/api/v3/uploads/444":
                    var check = Interlocked.Increment(ref _checks);
                    if (RejectFirstUpload && check == 1)
                        return Json(HttpStatusCode.OK, new
                        {
                            id = 444,
                            error = "&lt;b&gt;The timer stopped before the first trackpoint.&lt;/b&gt; refreshed-access https://example.test/private"
                        });
                    return check == 1
                        ? Json(HttpStatusCode.OK, new { id = 444 })
                        : Json(HttpStatusCode.OK, new { id = 444, activity_id = long.Parse(ActivityId) });
                default:
                    throw new InvalidOperationException($"Unexpected request: {request.Method} {request.RequestUri.AbsolutePath}");
            }
        }

        private static HttpResponseMessage Json(HttpStatusCode status, object payload) =>
            new(status) { Content = JsonContent.Create(payload) };
    }
}
