using CoreGrind.Core.Plans;
using CoreGrind.Core.Workouts;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Plans;

/// <summary>
/// Synced Hub workout revisions are rows of shared_workouts keyed by (hub_source, publication_id = Hub workout id,
/// hub_version). Exactly the newest downloaded, non-retracted revision of each Hub workout stays published, so it
/// is listed in Community like any other shared workout.
/// </summary>
internal static class HubWorkouts
{
    public static IQueryable<SharedWorkout> Revisions(AccountDbContext db, string source) =>
        db.SharedWorkouts.Where(workout => workout.HubSource == source);

    public static IQueryable<SharedWorkout> Exact(AccountDbContext db, string source, HubRevisionKey key) =>
        Revisions(db, source).Where(workout => workout.PublicationId == key.Id && workout.HubVersion == key.Version);

    public static HubRevisionKey Key(SharedWorkout workout) => new(workout.PublicationId, workout.HubVersion!.Value);

    /// <summary>A recorded revision that has not been downloaded yet. It stays unpublished until it is.</summary>
    public static SharedWorkout Placeholder(string source, HubRevisionKey key, DateTimeOffset now) => new()
    {
        PublicationId = key.Id, HubSource = source, HubVersion = key.Version, PublishedAtUtc = DateTimeOffset.UnixEpoch,
        UnpublishedAtUtc = now,
    };

    /// <summary>Stores a validated catalog entry in its row.</summary>
    public static void Fill(SharedWorkout row, ValidatedHubWorkout entry)
    {
        var workout = CalendarWorkouts.FromHubEntry(entry.EntryJson, entry.Key, row.HubSource);
        using var document = System.Text.Json.JsonDocument.Parse(entry.EntryJson);
        var root = document.RootElement;
        row.Name = workout.Name;
        row.NormalizedName = WorkoutRules.NormalizeName(workout.Name);
        row.DefinitionJson = root.GetProperty("definition").GetRawText();
        row.DurationSeconds = workout.DurationSeconds ?? 0;
        row.PublishedAtUtc = root.TryGetProperty("publishedAt", out var published) &&
            published.ValueKind == System.Text.Json.JsonValueKind.String ? published.GetDateTimeOffset() : DateTimeOffset.UnixEpoch;
        row.Author = root.GetProperty("attribution").GetProperty("author").GetString();
        row.HubEntryJson = entry.EntryJson;
        row.ContentHash = entry.ContentHash;
        row.Issue = null;
    }

    /// <summary>
    /// Publishes the newest available revision of each given Hub workout and unpublishes the rest. Run after saving
    /// row changes; it unpublishes before publishing so the one-published-row index never sees two at once.
    /// </summary>
    public static async Task RefreshCurrentAsync(AccountDbContext db, string source, IEnumerable<Guid> ids,
        DateTimeOffset now, CancellationToken cancellation)
    {
        foreach (var id in ids.Distinct())
        {
            var current = await Revisions(db, source).Where(workout => workout.PublicationId == id &&
                    workout.HubEntryJson != null && !workout.Retracted)
                .MaxAsync(workout => workout.HubVersion, cancellation);
            await Revisions(db, source).Where(workout => workout.PublicationId == id &&
                    workout.UnpublishedAtUtc == null && workout.HubVersion != current)
                .ExecuteUpdateAsync(setters => setters.SetProperty(workout => workout.UnpublishedAtUtc, now), cancellation);
            if (current is not null)
                await Revisions(db, source).Where(workout => workout.PublicationId == id && workout.HubVersion == current)
                    .ExecuteUpdateAsync(setters => setters.SetProperty(workout => workout.UnpublishedAtUtc, (DateTimeOffset?)null),
                        cancellation);
        }
    }
}
