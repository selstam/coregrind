using System.Text.Json;
using CoreGrind.Core.Plans;
using CoreGrind.Core.Workouts;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Plans;

internal sealed record PlanCatalogItem(Guid Id, int Version, string Name, string? Description, string Author,
    string License, DateTimeOffset? PublishedAt, PlanSummary Summary);
internal sealed record PlanDetailWorkout(Guid Id, int Version, string Name, double DurationSeconds,
    double? EstimatedTss, double? IntensityFactor, string? Focus, string? Difficulty);
internal sealed record PlanDetailSession(Guid SessionId, int DayOfWeek, string? Note, PlanDetailWorkout Workout,
    int? ProfileKey);
internal sealed record PlanDetailWeek(int Number, string? Note, string? Focus, PlanWeekTotals Totals,
    PlanDetailSession[] Sessions);
internal sealed record PlanDetailBlock(string? Name, string Phase, PlanDetailWeek[] Weeks);
internal sealed record PlanDetail(Guid Id, int Version, string Name, string? Description, string Author,
    string License, DateTimeOffset? PublishedAt, bool IsCurrent, bool CanActivate, string? Issue,
    PlanSummary Summary, PlanDetailBlock[] Blocks, JsonElement[] Profiles);

/// <summary>Rider-facing browsing of the synced local plan library. Reads only local data; Hub may be offline.</summary>
internal static class PlanCatalogEndpoints
{
    public static void MapPlanCatalog(this RouteGroupBuilder plans)
    {
        plans.MapGet("/catalog", Catalog);
        plans.MapGet("/{id:guid}/versions/{version:int}", Detail);
    }

    private static async Task<IResult> Catalog(AccountDbContext db, HubSource source, CancellationToken cancellation)
    {
        // Riders only see the current revision of plans that can be activated; admins see the rest in sync settings.
        var ready = await LibraryReadiness.Rows(db, source.Key).Where(plan => plan.IsCurrent && plan.Status == "ready")
            .Select(plan => new { plan.Id, plan.Version }).ToListAsync(cancellation);
        if (ready.Count == 0) return Results.Ok(Array.Empty<PlanCatalogItem>());

        var ids = ready.Select(plan => plan.Id).Distinct().ToArray();
        var entries = await db.HubPlanRevisions.AsNoTracking()
            .Where(plan => plan.Source == source.Key && ids.Contains(plan.Id) && plan.EntryJson != null)
            .Select(plan => new { plan.Id, plan.Version, plan.EntryJson }).ToListAsync(cancellation);
        var metrics = await Metrics(db, source.Key, ids, cancellation);
        var items = ready.Select(plan =>
        {
            var json = entries.Single(entry => entry.Id == plan.Id && entry.Version == plan.Version).EntryJson!;
            var outline = HubPlanOutlines.Read(json);
            var workouts = metrics.Where(row => row.PlanId == plan.Id && row.PlanVersion == plan.Version)
                .ToDictionary(row => new HubRevisionKey(row.Id, row.Version), row => row.Metrics);
            return new PlanCatalogItem(plan.Id, plan.Version, outline.Name, outline.Description, outline.Author,
                outline.License, outline.PublishedAt, HubPlanOutlines.Summarize(outline, workouts));
        }).OrderBy(item => item.Name, StringComparer.CurrentCultureIgnoreCase).ThenBy(item => item.Id).ToArray();
        return Results.Ok(items);
    }

    private static async Task<IResult> Detail(Guid id, int version, AccountDbContext db, HubSource source,
        CancellationToken cancellation)
    {
        var readiness = await LibraryReadiness.Rows(db, source.Key)
            .SingleOrDefaultAsync(plan => plan.Id == id && plan.Version == version, cancellation);
        var json = await db.HubPlanRevisions.AsNoTracking()
            .Where(plan => plan.Source == source.Key && plan.Id == id && plan.Version == version)
            .Select(plan => plan.EntryJson).SingleOrDefaultAsync(cancellation);
        if (readiness is null || json is null) return NotAvailable();

        var rows = await PlanWorkouts(db, source.Key, id, version).Where(workout => workout.HubEntryJson != null)
            .ToListAsync(cancellation);
        var outline = HubPlanOutlines.Read(json);
        var keys = outline.Weeks.SelectMany(week => week.Sessions).Select(session => session.Workout).ToHashSet();
        var workouts = rows.ToDictionary(HubWorkouts.Key, CalendarWorkouts.FromHub);
        // A pinned revision whose workouts are no longer stored cannot be shown faithfully.
        if (!keys.IsSubsetOf(workouts.Keys)) return NotAvailable();

        var metrics = workouts.ToDictionary(pair => pair.Key, pair => ToMetrics(pair.Value));
        var profiles = new List<JsonElement>();
        var profileKeys = new Dictionary<HubRevisionKey, int>();
        foreach (var row in rows.OrderBy(row => row.PublicationId).ThenBy(row => row.HubVersion))
        {
            using var document = JsonDocument.Parse(row.HubEntryJson!);
            profileKeys[HubWorkouts.Key(row)] = profiles.Count;
            profiles.Add(document.RootElement.GetProperty("definition").Clone());
        }

        var blocks = outline.Blocks.Select(block => new PlanDetailBlock(block.Name, block.Phase,
            block.Weeks.Select(week => new PlanDetailWeek(week.Number, week.Note, week.Focus,
                HubPlanOutlines.WeekTotals(week, metrics), week.Sessions.Select(session =>
                {
                    var workout = metrics[session.Workout];
                    return new PlanDetailSession(session.SessionId, session.DayOfWeek, session.Note,
                        new(session.Workout.Id, session.Workout.Version, workout.Name, workout.DurationSeconds,
                            workout.EstimatedTss, workout.IntensityFactor, workout.Focus, workout.Difficulty),
                        profileKeys.TryGetValue(session.Workout, out var key) ? key : null);
                }).ToArray())).ToArray())).ToArray();
        return Results.Ok(new PlanDetail(id, version, outline.Name, outline.Description, outline.Author,
            outline.License, outline.PublishedAt, readiness.IsCurrent, readiness.CanActivate, readiness.Issue,
            HubPlanOutlines.Summarize(outline, metrics), blocks, profiles.ToArray()));
    }

    /// <summary>The exact workout revisions one plan revision uses.</summary>
    internal static IQueryable<SharedWorkout> PlanWorkouts(AccountDbContext db, string source, Guid id, int version) =>
        from link in db.HubPlanWorkouts.AsNoTracking()
        join workout in db.SharedWorkouts.AsNoTracking()
            on new { Source = (string?)link.Source, Id = link.WorkoutId, Version = (int?)link.WorkoutVersion }
            equals new { Source = workout.HubSource, Id = workout.PublicationId, Version = workout.HubVersion }
        where link.Source == source && link.PlanId == id && link.PlanVersion == version
        select workout;

    internal static PlanWorkoutMetrics ToMetrics(CalendarWorkout workout) => new(workout.Name,
        workout.DurationSeconds ?? 0, workout.View.EstimatedTss, workout.IntensityFactor, workout.Focus,
        workout.Difficulty);

    private static async Task<List<MetricRow>> Metrics(AccountDbContext db, string source, Guid[] ids,
        CancellationToken cancellation) => await db.Database.SqlQuery<MetricRow>($"""
            SELECT link.plan_id AS "PlanId", link.plan_version AS "PlanVersion",
                   workout.publication_id AS "Id", workout.hub_version AS "Version",
                   workout.hub_entry -> 'definition' ->> 'name' AS "Name",
                   (workout.hub_entry -> 'metrics' ->> 'durationSeconds')::double precision AS "DurationSeconds",
                   (workout.hub_entry -> 'metrics' ->> 'estimatedTss')::double precision AS "EstimatedTss",
                   (workout.hub_entry -> 'metrics' ->> 'intensityFactor')::double precision AS "IntensityFactor",
                   workout.hub_entry -> 'classification' ->> 'trainingFocus' AS "Focus",
                   workout.hub_entry -> 'classification' ->> 'difficulty' AS "Difficulty"
            FROM hub_plan_workouts AS link
            JOIN shared_workouts AS workout ON workout.hub_source = link.source
                AND workout.publication_id = link.workout_id AND workout.hub_version = link.workout_version
            WHERE link.source = {source} AND link.plan_id = ANY({ids}) AND workout.hub_entry IS NOT NULL
            """).ToListAsync(cancellation);

    private static IResult NotAvailable() =>
        Results.Problem(statusCode: StatusCodes.Status404NotFound, title: "This plan is not available on this server.");

    private sealed record MetricRow(Guid PlanId, int PlanVersion, Guid Id, int Version, string Name,
        double DurationSeconds, double? EstimatedTss, double? IntensityFactor, string? Focus, string? Difficulty)
    {
        public PlanWorkoutMetrics Metrics => new(Name, DurationSeconds,
            EstimatedTss ?? WorkoutCatalogMetrics.EstimatedTss(DurationSeconds, IntensityFactor), IntensityFactor,
            Focus, Difficulty);
    }
}
