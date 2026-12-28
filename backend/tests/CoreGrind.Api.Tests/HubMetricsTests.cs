using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using CoreGrind.Api.InstanceReporting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class HubMetricsTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string Status = "/api/v1/account/hub-metrics";

    [Fact]
    public async Task Hub_requests_identify_the_instance_and_metrics_are_sent_only_after_opting_in()
    {
        var hub = new RecordingHub();
        using var root = database.CreateFactory();
        using var app = Configure(root, hub);
        using var admin = HubPlanSyncTests.Client(app, "Admin");
        using var member = HubPlanSyncTests.Client(app, "User");

        using (var forbidden = await member.GetAsync(Status))
            Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        var status = await admin.GetFromJsonAsync<JsonElement>(Status);
        Assert.False(status.GetProperty("enabled").GetBoolean());
        Assert.Equal(12, status.GetProperty("intervalHours").GetDouble());
        var instanceId = status.GetProperty("instanceId").GetGuid();

        await HubPlanSyncTests.RunSync(admin);
        var feed = hub.Requests.First(request => request.Path.EndsWith("/changes", StringComparison.Ordinal));
        Assert.Equal(instanceId.ToString("D"), feed.Instance);
        Assert.StartsWith("CoreGrind/", feed.UserAgent);
        Assert.Null(feed.Secret);
        Assert.DoesNotContain(hub.Requests, request => request.Path.Contains("/instances/", StringComparison.Ordinal));

        var enabled = await ChangeAsync(admin, true);
        Assert.True(enabled.GetProperty("enabled").GetBoolean());
        Assert.True(enabled.GetProperty("lastAttempt").GetProperty("succeeded").GetBoolean());
        var sent = hub.Requests.Single(request => request.Method == "POST");
        Assert.EndsWith($"/api/v1/instances/{instanceId:D}/metrics", sent.Path);
        Assert.Equal(instanceId.ToString("D"), sent.Instance);
        Assert.False(string.IsNullOrEmpty(sent.Secret));
        using (var body = JsonDocument.Parse(sent.Body!))
        {
            Assert.Equal(1, body.RootElement.GetProperty("schemaVersion").GetInt32());
            Assert.Equal(instanceId, body.RootElement.GetProperty("instanceId").GetGuid());
            var metrics = body.RootElement.GetProperty("metrics");
            Assert.True(metrics.GetProperty("users.total").GetInt32() >= 0);
            Assert.Equal(metrics.GetProperty("users.total").GetInt32(),
                metrics.GetProperty("users.sex.male").GetInt32() + metrics.GetProperty("users.sex.female").GetInt32() +
                metrics.GetProperty("users.sex.notSet").GetInt32());
            Assert.True(metrics.TryGetProperty("rides.last30d", out _));
            Assert.True(metrics.TryGetProperty("plans.active", out _));
            Assert.True(metrics.TryGetProperty("workouts.library.total", out _));
            Assert.Equal(JsonValueKind.Array, metrics.GetProperty("devices").ValueKind);
            Assert.Equal(body.RootElement.GetProperty("sentAtUtc").GetString(),
                enabled.GetProperty("lastSent").GetProperty("report").GetProperty("sentAtUtc").GetString());
        }

        var disabled = await ChangeAsync(admin, false);
        Assert.False(disabled.GetProperty("enabled").GetBoolean());
        Assert.False(disabled.GetProperty("deletePending").GetBoolean());
        var deleted = hub.Requests.Single(request => request.Method == "DELETE");
        Assert.Equal(sent.Secret, deleted.Secret);
        Assert.Single(hub.Requests, request => request.Method == "POST");
    }

    [Fact]
    public async Task Failures_are_shown_and_an_unconfirmed_opt_out_stays_pending()
    {
        var hub = new RecordingHub { MetricsStatus = HttpStatusCode.Forbidden };
        using var root = database.CreateFactory();
        using var app = Configure(root, hub);
        using var admin = HubPlanSyncTests.Client(app, "Admin");

        var enabled = await ChangeAsync(admin, true);
        var attempt = enabled.GetProperty("lastAttempt");
        Assert.False(attempt.GetProperty("succeeded").GetBoolean());
        Assert.Contains("403", attempt.GetProperty("error").GetString());

        var disabled = await ChangeAsync(admin, false);
        Assert.True(disabled.GetProperty("deletePending").GetBoolean());

        hub.MetricsStatus = HttpStatusCode.NoContent;
        await using (var scope = app.Services.CreateAsyncScope())
            await scope.ServiceProvider.GetRequiredService<HubMetrics>().RunDueAsync(CancellationToken.None);
        var status = await admin.GetFromJsonAsync<JsonElement>(Status);
        Assert.False(status.GetProperty("deletePending").GetBoolean());
        Assert.False(status.GetProperty("enabled").GetBoolean());
    }

    private static WebApplicationFactory<Program> Configure(AccountFactory root, RecordingHub hub) =>
        HubPlanSyncTests.Configure(root, $"http://hub.example.invalid/{Guid.NewGuid():N}/", _ => throw new InvalidOperationException())
            .WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
                services.AddHttpClient("CoreGrindHub").ConfigurePrimaryHttpMessageHandler(() => hub)));

    private static async Task<JsonElement> ChangeAsync(HttpClient client, bool enabled)
    {
        var csrf = await client.GetFromJsonAsync<JsonElement>("/api/v1/account/csrf");
        using var request = new HttpRequestMessage(HttpMethod.Post, Status) { Content = JsonContent.Create(new { enabled }) };
        request.Headers.Add("X-CSRF-TOKEN", csrf.GetProperty("token").GetString());
        using var response = await client.SendAsync(request);
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private sealed record HubRequest(string Method, string Path, string? Instance, string? Secret, string UserAgent, string? Body);

    private sealed class RecordingHub : HttpMessageHandler
    {
        public ConcurrentQueue<HubRequest> Requests { get; } = new();
        public HttpStatusCode MetricsStatus { get; set; } = HttpStatusCode.NoContent;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var uri = request.RequestUri!;
            Requests.Enqueue(new HubRequest(request.Method.Method, uri.AbsolutePath,
                request.Headers.TryGetValues(HubInstanceHeaders.InstanceHeader, out var instance) ? instance.Single() : null,
                request.Headers.TryGetValues(HubInstanceHeaders.SecretHeader, out var secret) ? secret.Single() : null,
                request.Headers.UserAgent.ToString(),
                request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken)));
            if (uri.AbsolutePath.EndsWith("/changes", StringComparison.Ordinal))
                return HubPlanSyncTests.Page(HubPlanSyncTests.Cursor(uri), []);
            if (uri.AbsolutePath.EndsWith("/metrics", StringComparison.Ordinal))
                return new HttpResponseMessage(MetricsStatus);
            return new HttpResponseMessage(HttpStatusCode.NotFound);
        }
    }
}
