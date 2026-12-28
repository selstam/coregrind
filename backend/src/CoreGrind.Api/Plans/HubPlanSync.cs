using System.Net;
using System.Text.Json;
using CoreGrind.Core.Plans;
using CoreGrind.Core.Workouts;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Plans;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Plans;

internal sealed record HubSource(Uri BaseAddress)
{
    public const string ConfigurationKey = "COREGRIND_HUB_BASEURL";
    public const string DefaultBaseAddress = "https://coregrind-hub.selstam.nu";
    public string Key => BaseAddress.AbsoluteUri;

    public static HubSource FromConfiguration(IConfiguration configuration)
    {
        var configured = configuration[ConfigurationKey]?.Trim();
        var value = string.IsNullOrEmpty(configured) ? DefaultBaseAddress : configured;
        if (!Uri.TryCreate(value, UriKind.Absolute, out var address) || address.Scheme is not ("http" or "https") ||
            string.IsNullOrEmpty(address.Host) || address.UserInfo.Length != 0 || !string.IsNullOrEmpty(address.Query) ||
            !string.IsNullOrEmpty(address.Fragment) || address.AbsoluteUri.Length > 511)
            throw new InvalidOperationException($"{ConfigurationKey} must be an absolute HTTP or HTTPS base URL.");
        return new(new Uri(address.AbsoluteUri.TrimEnd('/') + '/'));
    }
}

internal sealed record HubSyncResult(long Sequence, int Ready, int Pending, int Blocked, int Workouts = 0,
    int PendingWorkouts = 0);

internal sealed class HubPlanSync(AccountDbContext db, HttpClient http, HubSource source, TimeProvider time)
{
    private const int PageSize = 100;
    private const int MaximumPages = 20;
    private const int ExportBatch = 20;
    private const int WorkoutBatch = 100;
    internal const int MaximumResponseBytes = 264 * 1024 * 1024; // 1000 native workout definitions plus catalog metadata.
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    internal const string ClientName = "CoreGrindHub";

    private sealed record FeedPage(FeedItem[]? Items, long Next);
    private sealed record FeedItem(long Seq, string? Kind, string? Type, Guid Id, int Version);

    internal async Task<HubSyncResult> RunAsync(CancellationToken cancellation)
    {
        var feedCaughtUp = false;
        for (var index = 0; index < MaximumPages; index++)
        {
            var after = await SequenceAsync(cancellation);
            var page = await http.GetFromJsonAsync<FeedPage>($"api/v1/changes?after={after}&limit={PageSize}",
                JsonOptions, cancellation);
            ValidatePage(page, after);
            if (page!.Items!.Length == 0 ||
                (await ApplyPageAsync(after, page, cancellation) && page.Items.Length < PageSize))
            {
                feedCaughtUp = true;
                break;
            }
        }

        var pending = await db.HubPlanRevisions.AsNoTracking().Where(plan => plan.Source == source.Key &&
                plan.EntryJson == null && !plan.Blocked && !plan.Retracted)
            .OrderBy(plan => plan.LastAttemptUtc).ThenBy(plan => plan.Id).ThenBy(plan => plan.Version)
            .Take(ExportBatch).Select(plan => new HubRevisionKey(plan.Id, plan.Version)).ToListAsync(cancellation);
        foreach (var key in pending) await ImportAsync(key, cancellation);

        // Every published workout belongs in the library, not only those that plans reference.
        var workouts = await HubWorkouts.Revisions(db, source.Key).AsNoTracking()
            .Where(workout => workout.HubEntryJson == null && !workout.Retracted)
            .OrderBy(workout => workout.LastAttemptUtc != null).ThenBy(workout => workout.LastAttemptUtc)
            .ThenBy(workout => workout.PublicationId).ThenBy(workout => workout.HubVersion)
            .Take(WorkoutBatch).Select(workout => new HubRevisionKey(workout.PublicationId, workout.HubVersion!.Value))
            .ToListAsync(cancellation);
        foreach (var key in workouts) await ImportWorkoutAsync(key, cancellation);
        var pendingWorkouts = await HubWorkouts.Revisions(db, source.Key)
            .CountAsync(workout => workout.HubEntryJson == null && !workout.Retracted, cancellation);
        // Listed Hub workouts: one published revision each.
        var storedWorkouts = await HubWorkouts.Revisions(db, source.Key)
            .CountAsync(workout => workout.UnpublishedAtUtc == null, cancellation);

        var states = await LibraryReadiness.Rows(db, source.Key)
            .GroupBy(row => row.Status).Select(items => new { Status = items.Key, Count = items.Count() })
            .ToDictionaryAsync(group => group.Status, group => group.Count, cancellation);
        if (feedCaughtUp && states.GetValueOrDefault("pending") == 0 && pendingWorkouts == 0)
        {
            var completedAtUtc = time.GetUtcNow();
            await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
            await LibraryReadiness.LockAsync(db, cancellation);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO hub_sync_cursors (source, sequence, last_successful_sync_at_utc)
                VALUES ({source.Key}, 0, {completedAtUtc})
                ON CONFLICT (source) DO UPDATE SET last_successful_sync_at_utc =
                    GREATEST(hub_sync_cursors.last_successful_sync_at_utc, EXCLUDED.last_successful_sync_at_utc)
                """, cancellation);
            await transaction.CommitAsync(cancellation);
        }
        return new(await SequenceAsync(cancellation), states.GetValueOrDefault("ready"),
            states.GetValueOrDefault("pending"), states.GetValueOrDefault("blocked") + states.GetValueOrDefault("retracted"),
            storedWorkouts, pendingWorkouts);
    }

    private async Task<long> SequenceAsync(CancellationToken cancellation) =>
        await db.HubSyncCursors.AsNoTracking().Where(cursor => cursor.Source == source.Key)
            .Select(cursor => cursor.Sequence).SingleOrDefaultAsync(cancellation);

    private static void ValidatePage(FeedPage? page, long after)
    {
        if (page?.Items is not { Length: <= PageSize })
            throw new JsonException("The Hub change feed page is invalid.");
        var previous = after;
        foreach (var item in page.Items)
        {
            if (item is null || item.Seq <= previous || item.Id == Guid.Empty || item.Version <= 0 ||
                string.IsNullOrEmpty(item.Type) ||
                (item.Type is "plan" or "workout" && item.Kind is not ("published" or "superseded" or "retracted")))
                throw new JsonException("The Hub change feed has an invalid or unordered event.");
            previous = item.Seq;
        }
        if (page.Next != previous) throw new JsonException("The Hub change feed cursor does not match the page.");
    }

    private async Task<bool> ApplyPageAsync(long expected, FeedPage page, CancellationToken cancellation)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await LibraryReadiness.LockAsync(db, cancellation);
        var cursor = await db.HubSyncCursors.FindAsync([source.Key], cancellation);
        if ((cursor?.Sequence ?? 0) != expected)
        {
            db.ChangeTracker.Clear();
            return false;
        }
        if (cursor is null)
        {
            cursor = new HubSyncCursor { Source = source.Key };
            db.HubSyncCursors.Add(cursor);
        }
        foreach (var item in page.Items!)
        {
            if (item.Type == "plan")
            {
                var plan = await db.HubPlanRevisions.FindAsync([source.Key, item.Id, item.Version], cancellation);
                if (plan is null)
                {
                    plan = new HubPlanRevision { Source = source.Key, Id = item.Id, Version = item.Version };
                    db.HubPlanRevisions.Add(plan);
                }
                plan.IsCurrent = item.Kind == "published" && !plan.Retracted;
                if (item.Kind == "retracted") RetractPlan(plan);
            }
            else if (item is { Type: "workout", Kind: "retracted" })
                await RetractWorkoutAsync(new(item.Id, item.Version), cancellation);
            else if (item.Type == "workout" && await FindRevisionAsync(new(item.Id, item.Version), cancellation) is null)
                // Downloaded after the page commits, so the cursor never waits on an exact workout export.
                db.SharedWorkouts.Add(HubWorkouts.Placeholder(source.Key, new(item.Id, item.Version), time.GetUtcNow()));
        }
        cursor.Sequence = page.Next;
        await SaveAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        db.ChangeTracker.Clear();
        return true;
    }

    private async Task ImportAsync(HubRevisionKey key, CancellationToken cancellation)
    {
        ValidatedHubPlan? export = null;
        HubRevisionKey? retractedDependency = null;
        var planRetracted = false;
        string? failure = null;
        try
        {
            using var response = await http.GetAsync($"api/v1/plans/{key.Id:D}/versions/{key.Version}/export", cancellation);
            if (response.IsSuccessStatusCode)
                export = HubPlanExport.Read(await response.Content.ReadAsByteArrayAsync(cancellation), key);
            else if (response.StatusCode == HttpStatusCode.Gone)
            {
                using var problem = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(cancellation));
                if (problem.RootElement.ValueKind != JsonValueKind.Object)
                    failure = "Hub returned an incomplete retraction response.";
                else if (problem.RootElement.TryGetProperty("code", out var code) &&
                    code.ValueKind == JsonValueKind.String && code.GetString() == "plan_dependency_retracted" &&
                    problem.RootElement.TryGetProperty("workoutId", out var workoutId) &&
                    workoutId.ValueKind == JsonValueKind.String && workoutId.TryGetGuid(out var id) && id != Guid.Empty &&
                    problem.RootElement.TryGetProperty("workoutVersion", out var version) &&
                    version.ValueKind == JsonValueKind.Number && version.TryGetInt32(out var revision) && revision > 0)
                    retractedDependency = new(id, revision);
                else if (problem.RootElement.TryGetProperty("retractedAt", out _))
                    planRetracted = true;
                else
                    failure = "Hub returned an incomplete retraction response.";
            }
            else
                failure = $"Hub could not deliver the exact plan export (HTTP {(int)response.StatusCode}).";
        }
        catch (HubPlanValidationException exception)
        {
            failure = exception.Message;
        }
        catch (JsonException)
        {
            // Hub documents are untrusted. Keep response contents out of logs and user-visible errors.
            failure = "The plan export or one of its exact workout revisions failed validation.";
        }
        catch (HttpRequestException)
        {
            failure = "The Hub plan export could not be downloaded.";
        }
        catch (OperationCanceledException) when (!cancellation.IsCancellationRequested)
        {
            failure = "The Hub plan export did not respond in time.";
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await LibraryReadiness.LockAsync(db, cancellation);
        var plan = await db.HubPlanRevisions.FindAsync([source.Key, key.Id, key.Version], cancellation);
        if (plan is null)
        {
            db.ChangeTracker.Clear();
            return;
        }
        if (planRetracted)
            RetractPlan(plan);
        else if (retractedDependency is { } dependency)
        {
            await RetractWorkoutAsync(dependency, cancellation);
            if (!plan.Retracted) Block(plan, dependency);
        }
        else if (!plan.Retracted && !plan.Blocked && plan.EntryJson is null)
        {
            plan.LastAttemptUtc = time.GetUtcNow();
            plan.Issue = failure;
            if (export is not null) await SaveExportAsync(plan, export, cancellation);
        }
        await SaveAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        db.ChangeTracker.Clear();
    }

    private async Task SaveExportAsync(HubPlanRevision plan, ValidatedHubPlan export, CancellationToken cancellation)
    {
        var ids = export.Workouts.Select(workout => workout.Key.Id).Distinct().ToArray();
        var versions = export.Workouts.Select(workout => workout.Key.Version).Distinct().ToArray();
        var existing = (await HubWorkouts.Revisions(db, source.Key)
                .Where(workout => ids.Contains(workout.PublicationId) && versions.Contains(workout.HubVersion!.Value))
                .ToListAsync(cancellation))
            .ToDictionary(HubWorkouts.Key);
        foreach (var workout in export.Workouts)
        {
            if (!existing.TryGetValue(workout.Key, out var saved)) continue;
            if (saved.Retracted)
            {
                Block(plan, workout.Key);
                return;
            }
            if (saved.HubEntryJson is not null && saved.ContentHash != workout.ContentHash)
            {
                plan.Issue = "An exact workout revision differs from the previously validated local copy.";
                return;
            }
        }

        foreach (var workout in export.Workouts)
        {
            if (!existing.TryGetValue(workout.Key, out var saved))
            {
                saved = HubWorkouts.Placeholder(source.Key, workout.Key, time.GetUtcNow());
                db.SharedWorkouts.Add(saved);
            }
            if (saved.HubEntryJson is null)
            {
                HubWorkouts.Fill(saved, workout);
                touched.Add(workout.Key.Id);
            }
            db.HubPlanWorkouts.Add(new HubPlanWorkout
            {
                Source = source.Key, PlanId = plan.Id, PlanVersion = plan.Version,
                WorkoutId = workout.Key.Id, WorkoutVersion = workout.Key.Version,
            });
        }
        plan.Name = export.Name;
        plan.ContentHash = export.ContentHash;
        plan.EntryJson = export.EntryJson;
        plan.RequiredWorkoutCount = export.Workouts.Count;
        plan.Issue = null;
    }

    private async Task ImportWorkoutAsync(HubRevisionKey key, CancellationToken cancellation)
    {
        ValidatedHubWorkout? entry = null;
        var retracted = false;
        string? failure = null;
        try
        {
            using var response = await http.GetAsync($"api/v1/workouts/{key.Id:D}/versions/{key.Version}", cancellation);
            if (response.IsSuccessStatusCode)
                entry = HubPlanExport.ReadWorkoutEntry(await response.Content.ReadAsByteArrayAsync(cancellation), key);
            else if (response.StatusCode == HttpStatusCode.Gone)
                retracted = true;
            else
                failure = $"Hub could not deliver the exact workout revision (HTTP {(int)response.StatusCode}).";
        }
        catch (HubPlanValidationException exception)
        {
            failure = exception.Message;
        }
        catch (JsonException)
        {
            failure = "The workout revision failed validation.";
        }
        catch (HttpRequestException)
        {
            failure = "The Hub workout revision could not be downloaded.";
        }
        catch (OperationCanceledException) when (!cancellation.IsCancellationRequested)
        {
            failure = "The Hub workout revision did not respond in time.";
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await LibraryReadiness.LockAsync(db, cancellation);
        var workout = await FindRevisionAsync(key, cancellation);
        if (workout is null || workout.Retracted || workout.HubEntryJson is not null)
        {
            db.ChangeTracker.Clear();
            return;
        }
        if (retracted) await RetractWorkoutAsync(key, cancellation);
        else
        {
            workout.LastAttemptUtc = time.GetUtcNow();
            workout.Issue = failure;
            if (entry is not null)
            {
                HubWorkouts.Fill(workout, entry);
                touched.Add(key.Id);
            }
        }
        await SaveAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        db.ChangeTracker.Clear();
    }

    private async Task RetractWorkoutAsync(HubRevisionKey key, CancellationToken cancellation)
    {
        var workout = await FindRevisionAsync(key, cancellation);
        if (workout is null)
        {
            workout = HubWorkouts.Placeholder(source.Key, key, time.GetUtcNow());
            db.SharedWorkouts.Add(workout);
        }
        workout.Retracted = true;
        touched.Add(key.Id);
        var affected = await (from link in db.HubPlanWorkouts
            join plan in db.HubPlanRevisions on new { link.Source, Id = link.PlanId, Version = link.PlanVersion }
                equals new { plan.Source, plan.Id, plan.Version }
            where link.Source == source.Key && link.WorkoutId == key.Id && link.WorkoutVersion == key.Version
                && !plan.Retracted
            select plan).ToListAsync(cancellation);
        foreach (var plan in affected)
            if (!plan.Retracted) Block(plan, key);
    }

    // Hub workouts whose published revision may change with the current transaction.
    private readonly HashSet<Guid> touched = [];

    private async Task<SharedWorkout?> FindRevisionAsync(HubRevisionKey key, CancellationToken cancellation) =>
        db.SharedWorkouts.Local.FirstOrDefault(workout => workout.HubSource == source.Key &&
            workout.PublicationId == key.Id && workout.HubVersion == key.Version)
        ?? await HubWorkouts.Exact(db, source.Key, key).FirstOrDefaultAsync(cancellation);

    private async Task SaveAsync(CancellationToken cancellation)
    {
        await db.SaveChangesAsync(cancellation);
        await HubWorkouts.RefreshCurrentAsync(db, source.Key, touched, time.GetUtcNow(), cancellation);
        touched.Clear();
    }

    private static void RetractPlan(HubPlanRevision plan)
    {
        plan.IsCurrent = false;
        plan.Retracted = true;
        plan.Issue = "Hub retracted this plan revision.";
    }

    private static void Block(HubPlanRevision plan, HubRevisionKey workout)
    {
        plan.Blocked = true;
        plan.Issue = $"Hub retracted workout {workout.Id:D} version {workout.Version}.";
    }
}
