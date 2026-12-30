using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using CoreGrind.Api.Accounts;
using CoreGrind.Api.Plans;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Profiles;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace CoreGrind.Api.InstanceReporting;

internal sealed record MetricsAttempt(DateTimeOffset AttemptedAtUtc, bool Succeeded, string? Error);
internal sealed record MetricsSent(DateTimeOffset SentAtUtc, JsonElement Report);
internal sealed record HubMetricsStatus(bool Enabled, double IntervalHours, Guid? InstanceId, bool DeletePending,
    MetricsAttempt? LastAttempt, MetricsSent? LastSent);
internal sealed record ChangeHubMetrics(bool? Enabled);

/// <summary>Opt-in usage metrics for CoreGrind Hub (Hub ADR 0013). Off by default. When on, an aggregate report is sent
/// every <see cref="IntervalHours"/> hours; the Hub stores it with the address it came from. Turning metrics off asks
/// the Hub to delete stored reports and addresses, and retries until the Hub confirms.</summary>
internal sealed class HubMetrics(AccountDbContext db, HttpClient http, HubSource source, InstanceIdentityProvider identities,
    TimeProvider time, IConfiguration configuration)
{
    public const string EnabledKey = "hub.metrics.enabled";
    public const string DeletePendingKey = "hub.metrics.deletePending";
    public const string LastAttemptKey = "hub.metrics.lastAttempt";
    public const string LastSentKey = "hub.metrics.lastSent";
    public const string IntervalSetting = "COREGRIND_HUB_METRICS_INTERVALHOURS";
    public const double DefaultIntervalHours = 12;
    private const int SchemaVersion = 1;
    private static readonly TimeSpan ActiveWindow = TimeSpan.FromDays(30);
    private static readonly TimeSpan RetryAfterFailure = TimeSpan.FromHours(1);
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public double IntervalHours =>
        double.TryParse(configuration[IntervalSetting], System.Globalization.CultureInfo.InvariantCulture, out var hours)
            ? Math.Clamp(hours, 0.1, 24 * 7)
            : DefaultIntervalHours;

    public async Task<HubMetricsStatus> StatusAsync(CancellationToken cancellation) => new(
        await ReadAsync<bool>(EnabledKey, cancellation),
        IntervalHours,
        (await identities.GetAsync(cancellation))?.Id,
        await ReadAsync<bool>(DeletePendingKey, cancellation),
        await ReadAsync<MetricsAttempt>(LastAttemptKey, cancellation),
        await ReadAsync<MetricsSent>(LastSentKey, cancellation));

    public async Task<HubMetricsStatus> SetEnabledAsync(bool enabled, CancellationToken cancellation)
    {
        await WriteAsync(EnabledKey, enabled, cancellation);
        await WriteAsync(DeletePendingKey, !enabled, cancellation);
        if (enabled) await SendAsync(cancellation);
        else await ForgetAsync(cancellation);
        return await StatusAsync(cancellation);
    }

    /// <summary>Runs whatever is due: a pending deletion and, when enabled, the next report.</summary>
    public async Task RunDueAsync(CancellationToken cancellation)
    {
        if (await ReadAsync<bool>(DeletePendingKey, cancellation)) await ForgetAsync(cancellation);
        if (!await ReadAsync<bool>(EnabledKey, cancellation)) return;
        var last = await ReadAsync<MetricsAttempt>(LastAttemptKey, cancellation);
        var wait = last is { Succeeded: true } ? TimeSpan.FromHours(IntervalHours) : RetryAfterFailure;
        if (last is null || time.GetUtcNow() - last.AttemptedAtUtc >= wait) await SendAsync(cancellation);
    }

    public async Task SendAsync(CancellationToken cancellation)
    {
        var identity = await identities.GetAsync(cancellation);
        if (identity is null) return;
        var now = time.GetUtcNow();
        var report = new JsonObject
        {
            ["schemaVersion"] = SchemaVersion,
            ["instanceId"] = identity.Id.ToString("D"),
            ["sentAtUtc"] = now.UtcDateTime.ToString("O", System.Globalization.CultureInfo.InvariantCulture),
            ["metrics"] = await CollectAsync(now, cancellation),
        };
        var body = report.ToJsonString();

        string? error;
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, $"api/v1/instances/{identity.Id:D}/metrics")
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json"),
            };
            request.Headers.Add(HubInstanceHeaders.SecretHeader, identity.Secret);
            using var response = await http.SendAsync(request, cancellation);
            error = response.IsSuccessStatusCode ? null : await DescribeAsync(response, cancellation);
        }
        catch (Exception exception) when (exception is HttpRequestException ||
            exception is OperationCanceledException && !cancellation.IsCancellationRequested)
        {
            error = "Could not reach CoreGrind Hub.";
        }

        await WriteAsync(LastAttemptKey, new MetricsAttempt(now, error is null, error), cancellation);
        if (error is null)
        {
            using var document = JsonDocument.Parse(body);
            await WriteAsync(LastSentKey, new MetricsSent(now, document.RootElement.Clone()), cancellation);
        }
    }

    /// <summary>Asks the Hub to delete this instance's reports and addresses. Returns true when the Hub confirmed.</summary>
    public async Task<bool> ForgetAsync(CancellationToken cancellation)
    {
        var identity = await identities.GetAsync(cancellation);
        if (identity is null) return false;
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Delete, $"api/v1/instances/{identity.Id:D}/metrics");
            request.Headers.Add(HubInstanceHeaders.SecretHeader, identity.Secret);
            using var response = await http.SendAsync(request, cancellation);
            if (!response.IsSuccessStatusCode) return false;
        }
        catch (Exception exception) when (exception is HttpRequestException ||
            exception is OperationCanceledException && !cancellation.IsCancellationRequested)
        {
            return false;
        }
        await WriteAsync(DeletePendingKey, false, cancellation);
        return true;
    }

    /// <summary>Aggregate counts only. Nothing identifies a rider.</summary>
    internal async Task<JsonObject> CollectAsync(DateTimeOffset now, CancellationToken cancellation)
    {
        var since = now - ActiveWindow;
        var own = await db.LibraryEntries.CountAsync(entry => entry.Kind == "workout" && entry.DeletedAtUtc == null, cancellation);
        var hub = await HubWorkouts.Revisions(db, source.Key)
            .CountAsync(workout => workout.UnpublishedAtUtc == null && !workout.Retracted, cancellation);
        var community = await db.SharedWorkouts
            .CountAsync(workout => workout.HubSource == null && workout.UnpublishedAtUtc == null, cancellation);
        var devices = DeviceInventory.Count((await db.Database.SqlQuery<DeviceSourceRow>($$"""
                SELECT DISTINCT source ->> 'id' AS "Id", source ->> 'name' AS "Name", source ->> 'kind' AS "Kind",
                       COALESCE(source -> 'metrics', '[]'::jsonb)::text AS "Metrics"
                FROM activities AS ride
                CROSS JOIN LATERAL jsonb_array_elements(
                    CASE WHEN jsonb_typeof(ride.recording #> '{telemetry,sources}') = 'array'
                         THEN ride.recording #> '{telemetry,sources}' ELSE '[]'::jsonb END) AS source
                WHERE jsonb_typeof(source) = 'object'
                """).ToListAsync(cancellation))
            .Select(row => new RecordedDeviceSource(row.Id ?? "", row.Name ?? "", row.Kind ?? "", Metrics(row.Metrics))));

        // Riders without a completed profile count as not set, so the three counts add up to users.total.
        var users = await db.Users.CountAsync(cancellation);
        var male = await db.RiderProfiles.CountAsync(profile => profile.Values.Sex == ProfileRules.Male, cancellation);
        var female = await db.RiderProfiles.CountAsync(profile => profile.Values.Sex == ProfileRules.Female, cancellation);

        var devicesJson = new JsonArray();
        foreach (var device in devices)
            devicesJson.Add(new JsonObject { ["model"] = device.Model, ["category"] = device.Category, ["count"] = device.Count });

        return new JsonObject
        {
            ["app.version"] = ApplicationBuild.Version,
            ["users.total"] = users,
            ["users.sex.male"] = male,
            ["users.sex.female"] = female,
            ["users.sex.notSet"] = Math.Max(0, users - male - female),
            ["users.active30d"] = await db.AccountActivity.CountAsync(activity => activity.LastActiveAtUtc >= since, cancellation),
            ["rides.total"] = await db.Activities.CountAsync(cancellation),
            ["rides.last30d"] = await db.Activities.CountAsync(ride => ride.StartedAtUtc >= since, cancellation),
            ["plans.active"] = await db.ActivatedTrainingPlans.CountAsync(cancellation),
            ["workouts.library.total"] = own + hub + community,
            ["workouts.library.own"] = own,
            ["workouts.library.hub"] = hub,
            ["workouts.library.community"] = community,
            ["devices"] = devicesJson,
        };
    }

    private static string[] Metrics(string? json)
    {
        try
        {
            return JsonSerializer.Deserialize<string?[]>(json ?? "[]")?.OfType<string>().ToArray() ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }

    private static async Task<string> DescribeAsync(HttpResponseMessage response, CancellationToken cancellation)
    {
        string? title = null;
        try
        {
            if (response.Content.Headers.ContentType?.MediaType?.EndsWith("json", StringComparison.OrdinalIgnoreCase) == true)
            {
                using var problem = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellation));
                if (problem.RootElement.ValueKind == JsonValueKind.Object &&
                    problem.RootElement.TryGetProperty("title", out var value) && value.ValueKind == JsonValueKind.String)
                    title = value.GetString();
            }
        }
        catch (JsonException)
        {
        }
        var status = $"CoreGrind Hub answered {(int)response.StatusCode} {response.ReasonPhrase}".TrimEnd();
        return title is { Length: > 0 and <= 300 } ? $"{status}: {title}" : status + ".";
    }

    private async Task<T?> ReadAsync<T>(string key, CancellationToken cancellation)
    {
        var json = await db.SystemSettings.AsNoTracking().Where(setting => setting.Key == key)
            .Select(setting => setting.ValueJson).SingleOrDefaultAsync(cancellation);
        if (json is null) return default;
        try { return JsonSerializer.Deserialize<T>(json, JsonOptions); }
        catch (JsonException) { return default; }
    }

    private Task WriteAsync<T>(string key, T value, CancellationToken cancellation)
    {
        var json = JsonSerializer.Serialize(value, JsonOptions);
        return db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO system_settings (key, value) VALUES ({key}, CAST({json} AS jsonb))
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
            """, cancellation);
    }

    private sealed record DeviceSourceRow(string? Id, string? Name, string? Kind, string? Metrics);
}

internal static class HubMetricsEndpoints
{
    public static void AddHubMetrics(this WebApplicationBuilder builder)
    {
        builder.Services.AddSingleton<InstanceIdentityProvider>();
        builder.Services.AddTransient<HubInstanceHeaders>();
        builder.Services.AddScoped(services => new HubMetrics(services.GetRequiredService<AccountDbContext>(),
            services.GetRequiredService<IHttpClientFactory>().CreateClient(HubPlanSync.ClientName),
            services.GetRequiredService<HubSource>(), services.GetRequiredService<InstanceIdentityProvider>(),
            services.GetRequiredService<TimeProvider>(), services.GetRequiredService<IConfiguration>()));
        builder.Services.AddHostedService<HubMetricsWorker>();
    }

    /// <summary>Admin endpoints under <c>/api/v1/account</c>, which applies CSRF protection to changes.</summary>
    public static void Map(RouteGroupBuilder accounts)
    {
        var metrics = accounts.MapGroup("/hub-metrics")
            .RequireAuthorization(policy => policy.RequireRole(Invitations.AdminRole));
        metrics.MapGet("", (HubMetrics hubMetrics, CancellationToken cancellation) =>
            hubMetrics.StatusAsync(cancellation));
        metrics.MapPost("", async (ChangeHubMetrics request, HubMetrics hubMetrics, CancellationToken cancellation) =>
            request.Enabled is { } enabled
                ? Results.Ok(await hubMetrics.SetEnabledAsync(enabled, cancellation))
                : Results.Problem(statusCode: 400, title: "Set enabled to true or false."));
    }
}

internal sealed class HubMetricsWorker(IServiceScopeFactory scopes, AccountAvailability availability, TimeProvider time,
    ILogger<HubMetricsWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!availability.Configured) return;
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(5), time);
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<HubMetrics>().RunDueAsync(stoppingToken);
            }
            catch (Exception exception) when (exception is NpgsqlException or TimeoutException ||
                exception is InvalidOperationException { InnerException: NpgsqlException })
            {
                logger.LogWarning("Hub metrics could not run. They will retry.");
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                // Metrics are optional; an unexpected failure must never stop the server.
                logger.LogError(exception, "Hub metrics failed. They will retry.");
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (OperationCanceledException exception)
            {
                logger.LogError(exception, "Hub metrics failed. They will retry.");
            }
        }
    }
}
