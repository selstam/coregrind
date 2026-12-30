using System.Security.Claims;
using System.Text;
using System.Text.Json;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Fitness;
using CoreGrind.Core.Profiles;
using CoreGrind.Api.Integrations;
using CoreGrind.Api.Plans;
using CoreGrind.Api.Social;
using CoreGrind.Api.Accounts;
using CoreGrind.Core.Workouts;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace CoreGrind.Api.Activities;

public static partial class ActivityEndpoints
{
    private sealed record ActivitySyncEntry(Guid Id, long Revision, DateTimeOffset SavedAtUtc, string UploadHash,
        string? CalendarMatchState, bool FitReady);
    public static void MapActivityEndpoints(this WebApplication app)
    {
        var group = app.MapGroup("/api/v1/activities").RequireAuthorization().WithTags("Activities");
        group.AddEndpointFilter(async (context, next) =>
        {
            if (context.HttpContext.Request.Headers.TryGetValue("X-CoreGrind-Owner", out var expectedOwner) && expectedOwner != Owner(context.HttpContext))
                return Results.Problem(statusCode: 409, title: "The signed-in account changed. Return to this activity with its original account.");
            if (!HttpMethods.IsGet(context.HttpContext.Request.Method))
            {
                try { await context.HttpContext.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(context.HttpContext); }
                catch (AntiforgeryValidationException) { return Results.Problem(statusCode: 400, title: "Security check failed. Refresh and retry synchronization."); }
                if (context.HttpContext.Request.Headers["X-CoreGrind-Owner"] != Owner(context.HttpContext))
                    return Results.Problem(statusCode: 409, title: "The signed-in account changed. Sign in with the original account to synchronize this activity.");
            }
            return await next(context);
        });
        group.MapGet("/", async (HttpContext context, AccountDbContext db, int? offset, CancellationToken ct) =>
        {
            if (offset is < 0 or > 1000000) return Results.BadRequest();
            var user = Owner(context);
            var query = db.Activities.AsNoTracking().Where(a => a.UserId == user);
            var total = await query.CountAsync(ct);
            var items = new List<ActivitySummary>();
            var page = query.OrderByDescending(a => a.EndedAtUtc).ThenBy(a => a.Id).Skip(offset ?? 0).Take(20)
                .Select(a => new { a.Id, a.Name, a.Revision, a.Status, a.StartedAtUtc, a.EndedAtUtc,
                    a.ActiveSeconds, a.SensorData, a.SavedAtUtc, a.TrainingStressScore, a.RecordingJson });
            await foreach (var a in page.AsAsyncEnumerable().WithCancellation(ct))
            {
                var recording = ActivityRules.Read(a.RecordingJson);
                var samples = recording.Telemetry?.Samples ?? [];
                var snapshot = recording.Snapshot;
                items.Add(new(a.Id, a.Name, a.Revision, a.Status, a.StartedAtUtc, a.EndedAtUtc,
                    a.ActiveSeconds, a.SensorData, a.SavedAtUtc,
                    ActivityMetrics.Statistics(samples, sample => sample.PowerWatts).Average,
                    recording.VirtualDistance?.DistanceMeters, PowerPreview(samples),
                    snapshot.Workout is null ? null : new(JsonSerializer.SerializeToElement(snapshot.Workout, WorkoutJson.Options),
                        snapshot.FtpWatts, snapshot.InitialIntensityPercent,
                        snapshot.IntensityPercent, snapshot.Events
                            .Where(e => e.Type == "intensity" && e.IntensityPercent.HasValue)
                            .Take(2001)
                            .Select(e => new ActivityProfileChange(e.Type, e.ActiveSeconds, e.IntensityPercent!.Value)).ToArray()),
                    TrainingStressScore: a.TrainingStressScore));
            }
            // One lookup per page, so the list can show each ride's Strava state without a request per row.
            var ids = items.Select(i => i.Id).ToArray();
            var strava = await db.ActivityDeliveries.AsNoTracking()
                .Where(d => d.UserId == user && d.Destination == StravaClient.Destination && ids.Contains(d.ActivityId))
                .ToDictionaryAsync(d => d.ActivityId, d => d.State, ct);
            items = items.Select(i => strava.TryGetValue(i.Id, out var state)
                ? i with { StravaState = IntegrationEndpoints.WireState(state) } : i).ToList();
            return Results.Ok(new { items, total, offset = offset ?? 0, pageSize = 20 });
        });
        group.MapGet("/default-visibility", async (HttpContext context, AccountDbContext db, CancellationToken ct) =>
        {
            var user = Owner(context);
            var visibility = await db.RiderProfiles.Where(p => p.UserId == user && p.CompletedAtUtc != null)
                .Select(p => p.Values.AccountVisibility).SingleOrDefaultAsync(ct);
            return Results.Ok(new { visibility = ProfileRules.IsSupportedVisibility(visibility) ? visibility : ProfileRules.PrivateVisibility });
        });
        group.MapGet("/{id:guid}", async (Guid id, HttpContext context, AccountDbContext db, CancellationToken ct) =>
        {
            var user = Owner(context);
            var entry = await db.Activities.AsNoTracking().Where(a => a.Id == id && a.UserId == user)
                .Select(a => new { a.Revision, a.SavedAtUtc, a.RecordingJson }).SingleOrDefaultAsync(ct);
            if (entry is null) return Results.NotFound();
            var hasBluetoothDebug = await db.ActivityBluetoothDebugBatches
                .AnyAsync(batch => batch.UserId == user && batch.ActivityId == id, ct);
            return Results.Ok(new { entry.Revision, entry.SavedAtUtc, hasBluetoothDebug, record = JsonSerializer.Deserialize<JsonElement>(entry.RecordingJson) });
        });
        group.MapGet("/{id:guid}/fit", async (Guid id, HttpContext context, AccountDbContext db, CancellationToken ct) =>
        {
            var fit = await SavedActivityFit.Load(db, Owner(context), id, ct);
            if (fit is null) return Results.NotFound();
            context.Response.Headers.CacheControl = "private, no-store";
            return Results.File(fit.Bytes, "application/vnd.ant.fit", $"coregrind-{fit.EndedAtUtc:yyyy-MM-dd}-{id}.fit");
        });
        group.MapDeliveryEndpoints();
        group.MapPost("/{id:guid}/bluetooth-debug", SaveBluetoothDebug).RequireRateLimiting("connection-diagnostics");
        group.MapGet("/{id:guid}/bluetooth-debug", ReadBluetoothDebug);
        group.MapGet("/{id:guid}/bluetooth-debug/download", (Guid id, HttpContext context, AccountDbContext db,
            CancellationToken ct) => BluetoothDebugExport.Download(context, db, Owner(context), id, ct));
        group.MapPost("/{id:guid}/sync", Sync);
        group.MapPost("/import", Import);
        group.MapGet("/{id:guid}/calendar-link", ActivityCalendarLink.Status);
        group.MapPost("/{id:guid}/calendar-link", ActivityCalendarLink.Choose);
        group.MapPost("/{id:guid}/metadata", Metadata);
        group.MapGet("/{id:guid}/ftp", GetFtpAssessment);
        group.MapPost("/{id:guid}/ftp", DecideFtpAssessment);
    }
    internal static ActivityPowerPoint[] PowerPreview(ActivitySample[] samples)
    {
        const int maxPoints = 120;
        var count = samples.Count(sample => sample.PowerWatts is not null);
        var stride = Math.Max(1, (int)Math.Ceiling((count - 1) / (double)(maxPoints - 1)));
        var points = new List<ActivityPowerPoint>();
        var index = 0;
        foreach (var sample in samples)
        {
            if (sample.PowerWatts is not { } watts) continue;
            if (index % stride == 0 || index == count - 1)
                points.Add(new(sample.ActiveSeconds, watts));
            index++;
        }
        return points.ToArray();
    }
    private static string Owner(HttpContext context) => context.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
    private static IResult Ack(ActivitySyncEntry entry) => Results.Ok(new { entry.Id, entry.Revision, entry.SavedAtUtc, fitReady = entry.FitReady, uploadHash = entry.UploadHash });
    private static IResult Ack(ActivityEntry entry) => Ack(new ActivitySyncEntry(entry.Id, entry.Revision,
        entry.SavedAtUtc, entry.UploadHash, entry.CalendarMatchState, entry.FitFile.Length > 0));
    private static IResult Conflict() => Results.Problem(statusCode: 409, title: "This activity ID already has a different recording on the server. Your local copy has been retained; export it before resolving the conflict.");

    private static async Task<IResult> Sync(Guid id, JsonElement document, HttpContext context, AccountDbContext db,
        RideCheers cheers, FirstWorkoutMailer firstWorkoutMailer, CancellationToken ct)
    {
        ActivityRecording record;
        try
        {
            var json = document.GetRawText();
            if (json.Length > 32 * 1024 * 1024 || Encoding.UTF8.GetByteCount(json) > ActivityRules.MaximumBytes)
                return Results.Problem(statusCode: 413, title: "Activity exceeds the recording upload limit. Your local copy is retained.");
            record = ActivityRules.Read(json);
            ActivityRules.Validate(record, Owner(context), id);
            if (record.Import is not null) throw new ArgumentException("Imported rides are added with FIT import.");
        }
        catch (Exception e) when (e is JsonException or ArgumentException or NullReferenceException)
        { return Results.Problem(statusCode: 400, title: e is ArgumentException ? e.Message : "The activity recording format is invalid or unsupported. Your local copy is retained."); }
        var user = Owner(context);
        var hash = ActivityRules.UploadHash(record);
        var existing = await db.Activities.AsNoTracking().Where(a => a.Id == id && a.UserId == user)
            .Select(a => new ActivitySyncEntry(a.Id, a.Revision, a.SavedAtUtc, a.UploadHash,
                a.CalendarMatchState, a.FitFile.Length > 0)).SingleOrDefaultAsync(ct);
        if (existing is not null)
            return await Finish(existing);
        var cheerCount = await cheers.FinishActivity(db, id, user, record.Snapshot.StartedAtUtc!.Value, ct);
        record = record with { CheerCount = cheerCount is > 0 ? cheerCount : null };
        // Generate before insertion: one transaction makes the original recording
        // and downloadable FIT durable together, including on an ambiguous retry.
        var entry = new ActivityEntry
        {
            Id = id, UserId = user, Name = record.Name, Notes = record.Notes, Rpe = record.Rpe,
            UploadHash = hash, RecordingJson = ActivityRules.Write(record), FitFile = ActivityFit.Generate(record),
            StartedAtUtc = record.Snapshot.StartedAtUtc!.Value, EndedAtUtc = record.Snapshot.EndedAtUtc!.Value,
            LocalStartDate = await ActivityCalendarLink.StartDate(record.Snapshot, user, db, ct),
            CalendarMatchState = record.Snapshot.ActiveSeconds > 0 &&
                (record.Snapshot.Status is "completed" or "endedEarly" || record.Snapshot.RampEnd is not null)
                ? ActivityCalendarLink.Pending : null,
            SavedAtUtc = DateTimeOffset.UtcNow, ActiveSeconds = record.Snapshot.ActiveSeconds,
            Status = record.Snapshot.Status, SensorData = ActivityRules.SensorData(record),
            Visibility = record.Visibility ?? ProfileRules.PrivateVisibility,
        };
        entry.FtpAssessmentJson = await CalculateFtpAssessment(record, db, ct);
        ActivityFitnessMetrics.Apply(entry, record);
        db.Activities.Add(entry);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: "23505" })
        {
            db.Entry(entry).State = EntityState.Detached;
            existing = await db.Activities.AsNoTracking().Where(a => a.Id == id && a.UserId == user)
                .Select(a => new ActivitySyncEntry(a.Id, a.Revision, a.SavedAtUtc, a.UploadHash,
                    a.CalendarMatchState, a.FitFile.Length > 0)).SingleAsync(ct);
            return await Finish(existing);
        }
        firstWorkoutMailer.TryQueue(user, record);
        return await Finish(new ActivitySyncEntry(entry.Id, entry.Revision, entry.SavedAtUtc, entry.UploadHash,
            entry.CalendarMatchState, entry.FitFile.Length > 0));

        async Task<IResult> Finish(ActivitySyncEntry saved)
        {
            if (saved.UploadHash != hash || !saved.FitReady) return Conflict();
            if (saved.CalendarMatchState == ActivityCalendarLink.Pending)
            {
                await ActivityCalendarLink.Resolve(id, user, record.Snapshot, db, ct);
            }
            return Ack(saved);
        }
    }
    private static async Task<IResult> Metadata(Guid id, ActivityMetadata request, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.Name) || request.Name.Length > 160 || request.Name.Contains('\0') ||
            request.Notes is null || request.Notes.Length > 8000 || request.Notes.Contains('\0') || request.Rpe is not (null or >= 1 and <= 10))
            return Results.Problem(statusCode: 400, title: "Activity name, notes or effort is invalid.");
        if (request.Visibility is not null && !ProfileRules.IsSupportedVisibility(request.Visibility))
            return Results.Problem(statusCode: 400, title: "Activity visibility is invalid.");
        var user = Owner(context);
        var entry = await db.Activities.SingleOrDefaultAsync(a => a.Id == id && a.UserId == user, ct);
        if (entry is null) return Results.NotFound();
        if (entry.Revision != request.ExpectedRevision)
            return Results.Problem(statusCode: 409, title: "Activity details changed in another window. Keep your edits and reload before saving again.");
        var old = ActivityRules.Read(entry.RecordingJson);
        var record = old with { Name = request.Name.Trim(), Notes = request.Notes, Rpe = request.Rpe, Visibility = request.Visibility ?? old.Visibility };
        // An imported ride keeps the rider's original FIT file as its download.
        if (entry.Origin == ActivityOrigins.Recorded &&
            (record.Name != old.Name || record.Notes != old.Notes || record.Rpe != old.Rpe))
            entry.FitFile = ActivityFit.Generate(record);
        entry.Name = record.Name; entry.Notes = record.Notes; entry.Rpe = record.Rpe;
        entry.Visibility = record.Visibility ?? ProfileRules.PrivateVisibility;
        entry.RecordingJson = ActivityRules.Write(record); entry.Revision++;
        try { await db.SaveChangesAsync(ct); return Ack(entry); }
        catch (DbUpdateConcurrencyException) { return Results.Problem(statusCode: 409, title: "Activity details changed in another window. Reload before saving again."); }
    }
}
public sealed record ActivityMetadata(string Name, string Notes, int? Rpe, long ExpectedRevision, string? Visibility = null);
public sealed record ActivitySummary(Guid Id, string Name, long Revision, string Status, DateTimeOffset StartedAtUtc,
    DateTimeOffset EndedAtUtc, double ActiveSeconds, string SensorData, DateTimeOffset SavedAtUtc,
    double? AveragePowerWatts, double? DistanceMeters, ActivityPowerPoint[] PowerTrace,
    ActivityProfileSnapshot? ProfileSnapshot, string? StravaState = null, double? TrainingStressScore = null);
public sealed record ActivityPowerPoint(double ActiveSeconds, double PowerWatts);
public sealed record ActivityProfileSnapshot(JsonElement Workout, double? FtpWatts, int InitialIntensityPercent,
    int IntensityPercent, ActivityProfileChange[] Events);
public sealed record ActivityProfileChange(string Type, double ActiveSeconds, int IntensityPercent);
