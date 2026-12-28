using System.Text.Json;
using System.Text.Json.Serialization;
using CoreGrind.Core.Plans;
using CoreGrind.Core.Workouts;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Plans;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Plans;

internal sealed record CalendarWorkoutChoice(string Kind, Guid Id, long Version);
internal sealed record CalendarWorkout(string Kind, Guid? Id, long? Version, string Name, double? DurationSeconds,
    string? Focus = null, double? EstimatedTss = null, string? Source = null, JsonElement? Definition = null,
    double? IntensityFactor = null, string? Difficulty = null)
{
    [JsonIgnore]
    public CalendarWorkoutView View => new(Kind, Id, Version, Name, DurationSeconds, Focus,
        EstimatedTss ?? (DurationSeconds is { } duration && IntensityFactor is { } factor
            ? WorkoutCatalogMetrics.EstimatedTss(duration, factor) : null), IntensityFactor);
}
internal sealed record CalendarWorkoutView(string Kind, Guid? Id, long? Version, string Name,
    double? DurationSeconds, string? Focus, double? EstimatedTss, double? IntensityFactor);
internal sealed record WorkoutPickerOption(string Kind, Guid Id, long Version, string Name, double DurationSeconds,
    string? Focus, double? EstimatedTss);

internal static class CalendarWorkouts
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    public static string Write(CalendarWorkout workout) => JsonSerializer.Serialize(workout, JsonOptions);
    public static CalendarWorkout Read(string json) => JsonSerializer.Deserialize<CalendarWorkout>(json, JsonOptions)!;
    public static CalendarWorkout Original(TrainingCalendarEntry entry) => Read(entry.OriginalWorkoutJson);
    public static CalendarWorkout Selected(TrainingCalendarEntry entry) =>
        Read(entry.ReplacementWorkoutJson ?? entry.OriginalWorkoutJson);

    public static CalendarWorkout FromHub(SharedWorkout row) =>
        FromHubEntry(row.HubEntryJson!, HubWorkouts.Key(row), row.HubSource);

    public static CalendarWorkout FromHubEntry(string entryJson, HubRevisionKey key, string? source)
    {
        using var entry = JsonDocument.Parse(entryJson);
        var catalog = entry.RootElement;
        var definition = catalog.GetProperty("definition");
        var metrics = catalog.GetProperty("metrics");
        var classification = catalog.GetProperty("classification");
        return new("hub", key.Id, key.Version, definition.GetProperty("name").GetString()!,
            metrics.GetProperty("durationSeconds").GetDouble(),
            classification.GetProperty("trainingFocus").GetString(),
            OptionalMetric(metrics, "estimatedTss"), source,
            IntensityFactor: OptionalMetric(metrics, "intensityFactor"),
            Difficulty: classification.GetProperty("difficulty").GetString());
    }

    private static double? OptionalMetric(JsonElement metrics, string name) =>
        metrics.GetProperty(name) is { ValueKind: JsonValueKind.Number } value ? value.GetDouble() : null;

    private static CalendarWorkout FromPersonal(LibraryEntry entry)
    {
        using var document = JsonDocument.Parse(entry.DefinitionJson);
        var intensity = entry.IntensityFactor ?? PersonalIntensity(entry.DefinitionJson);
        return new("personal", entry.Id, entry.Revision, entry.Name, entry.DurationSeconds, entry.TrainingFocus,
            WorkoutCatalogMetrics.EstimatedTss(entry.DurationSeconds, intensity), Definition: document.RootElement.Clone(),
            IntensityFactor: intensity);
    }

    private static double? PersonalIntensity(string definition) =>
        WorkoutCatalogMetrics.IntensityFactor(WorkoutCompiler.Compile(WorkoutJson.Read(definition)!));

    public static async Task<CalendarWorkout?> Find(AccountDbContext db, string owner, string hubSource,
        CalendarWorkoutChoice choice, CancellationToken cancellation)
    {
        if (choice is { Kind: "personal", Version: > 0 })
        {
            var workout = await db.LibraryEntries.AsNoTracking().SingleOrDefaultAsync(entry => entry.UserId == owner &&
                entry.Id == choice.Id && entry.Kind == "workout" && entry.DeletedAtUtc == null &&
                entry.Revision == choice.Version, cancellation);
            return workout is null ? null : FromPersonal(workout);
        }
        if (choice is not { Kind: "hub", Version: > 0 and <= int.MaxValue }) return null;
        var hubWorkout = await HubWorkouts.Exact(db, hubSource, new(choice.Id, (int)choice.Version)).AsNoTracking()
            .SingleOrDefaultAsync(row => row.HubEntryJson != null && !row.Retracted, cancellation);
        return hubWorkout is null ? null : FromHub(hubWorkout);
    }

    public static async Task<IResult> Picker(HttpContext context, string? q, AccountDbContext db, HubSource hub,
        CancellationToken cancellation)
    {
        if (q is { Length: > 160 }) return CalendarSecurity.Invalid("Use a workout search of up to 160 characters.");
        string term;
        try { term = WorkoutRules.NormalizeName(q ?? ""); }
        catch (ArgumentException) { return CalendarSecurity.Invalid("The workout search contains invalid characters."); }

        var owner = CalendarSecurity.Owner(context);
        var personal = await Personal(db, owner).Where(entry => entry.NormalizedName.Contains(term))
            .OrderBy(entry => entry.NormalizedName).ThenBy(entry => entry.Id).Take(40)
            .ToListAsync(cancellation);
        var catalog = await Catalog(db, hub.Key, term, focus: null, cancellation);
        return Results.Ok(personal.Select(entry =>
        {
            var intensity = entry.IntensityFactor ?? PersonalIntensity(entry.DefinitionJson);
            return new WorkoutPickerOption("personal", entry.Id, entry.Revision, entry.Name, entry.DurationSeconds,
                entry.TrainingFocus, WorkoutCatalogMetrics.EstimatedTss(entry.DurationSeconds, intensity));
        }).Concat(catalog.Select(entry => entry.Option)));
    }

    public static async Task<IResult> Replacements(Guid id, int revision, HttpContext context, AccountDbContext db,
        HubSource hub, CancellationToken cancellation)
    {
        var owner = CalendarSecurity.Owner(context);
        var entry = await TrainingCalendarEndpoints.ForOwner(db, owner).AsNoTracking()
            .SingleOrDefaultAsync(item => item.Id == id, cancellation);
        if (entry is null) return Results.NotFound();
        if (entry.Revision != revision || entry.Status != "scheduled") return CalendarSecurity.Conflict();

        var selected = Selected(entry);
        if (selected.Focus is not { } focus || selected.DurationSeconds is not { } duration)
            return Results.Ok(Array.Empty<WorkoutPickerOption>());

        // Earlier calendar snapshots pin the same exact Hub definition without its comparison metrics.
        if (selected.Kind == "hub" && selected.Difficulty is null)
        {
            var pinned = await HubWorkouts.Exact(db, selected.Source!, new(selected.Id!.Value, (int)selected.Version!.Value))
                .AsNoTracking().SingleOrDefaultAsync(workout => workout.HubEntryJson != null, cancellation);
            if (pinned is not null) selected = FromHub(pinned);
        }

        var personal = await Personal(db, owner).Where(workout => workout.TrainingFocus == focus)
            .Select(workout => new { workout.Id, workout.Revision, workout.Name, workout.DurationSeconds,
                workout.TrainingFocus, workout.IntensityFactor }).ToListAsync(cancellation);
        var catalog = await Catalog(db, hub.Key, term: "", focus, cancellation);
        var target = new WorkoutSimilarityMetrics(duration, selected.IntensityFactor, selected.Difficulty);
        var options = personal.Select(workout => (
                Option: new WorkoutPickerOption("personal", workout.Id, workout.Revision, workout.Name,
                    workout.DurationSeconds, workout.TrainingFocus, WorkoutCatalogMetrics.EstimatedTss(workout.DurationSeconds, workout.IntensityFactor)),
                workout.IntensityFactor, Difficulty: (string?)null))
            .Concat(catalog.Select(workout => (workout.Option, workout.IntensityFactor, workout.Difficulty)))
            .Where(item => item.Option.Kind != selected.Kind || item.Option.Id != selected.Id)
            .OrderBy(item => WorkoutSimilarity.Rank(target,
                new(item.Option.DurationSeconds, item.IntensityFactor, item.Difficulty)))
            .ThenBy(item => item.Option.Id)
            .ThenBy(item => item.Option.Kind, StringComparer.Ordinal)
            .Take(20)
            .Select(item => item.Option)
            .ToArray();
        return Results.Ok(options);
    }

    private static IQueryable<LibraryEntry> Personal(AccountDbContext db, string owner) =>
        db.LibraryEntries.AsNoTracking().Where(entry => entry.UserId == owner &&
            entry.Kind == "workout" && entry.DeletedAtUtc == null);

    private static Task<List<HubPickerRow>> Catalog(AccountDbContext db, string source, string term, string? focus,
        CancellationToken cancellation) => db.Database.SqlQuery<HubPickerRow>($"""
            SELECT workout.publication_id AS "Id", workout.hub_version::bigint AS "Version",
                   workout.hub_entry -> 'definition' ->> 'name' AS "Name",
                   (workout.hub_entry -> 'metrics' ->> 'durationSeconds')::double precision AS "DurationSeconds",
                   workout.hub_entry -> 'classification' ->> 'trainingFocus' AS "Focus",
                   (workout.hub_entry -> 'metrics' ->> 'intensityFactor')::double precision AS "IntensityFactor",
                   workout.hub_entry -> 'classification' ->> 'difficulty' AS "Difficulty",
                   (workout.hub_entry -> 'metrics' ->> 'estimatedTss')::double precision AS "EstimatedTss"
            FROM shared_workouts AS workout
            WHERE workout.hub_source = {source} AND workout.unpublished_at_utc IS NULL AND workout.hub_entry IS NOT NULL
                AND strpos(upper(workout.hub_entry -> 'definition' ->> 'name'), {term}) > 0
                AND ({focus}::text IS NULL OR workout.hub_entry -> 'classification' ->> 'trainingFocus' = {focus}::text)
            ORDER BY upper(workout.hub_entry -> 'definition' ->> 'name'), workout.publication_id
            LIMIT { (focus is null ? 40 : int.MaxValue) }
            """).ToListAsync(cancellation);

    public static async Task<Dictionary<CalendarWorkout, JsonElement>> Profiles(AccountDbContext db,
        IEnumerable<CalendarWorkout> workouts, CancellationToken cancellation)
    {
        var profiles = new Dictionary<CalendarWorkout, JsonElement>();
        var missing = workouts.Where(workout => workout.Kind == "hub").Distinct().ToArray();
        foreach (var group in missing.GroupBy(workout => workout.Source))
        {
            var ids = group.Select(workout => workout.Id!.Value).Distinct().ToArray();
            var versions = group.Select(workout => (int)workout.Version!.Value).Distinct().ToArray();
            var rows = await HubWorkouts.Revisions(db, group.Key!).AsNoTracking().Where(workout =>
                    !workout.Retracted && workout.HubEntryJson != null &&
                    ids.Contains(workout.PublicationId) && versions.Contains(workout.HubVersion!.Value))
                .ToDictionaryAsync(workout => (workout.PublicationId, workout.HubVersion!.Value), cancellation);
            foreach (var workout in group)
            {
                if (!rows.TryGetValue((workout.Id!.Value, (int)workout.Version!.Value), out var row)) continue;
                using var document = JsonDocument.Parse(row.HubEntryJson!);
                profiles.Add(workout, document.RootElement.GetProperty("definition").Clone());
            }
        }
        return profiles;
    }

    private sealed record HubPickerRow(Guid Id, long Version, string Name, double DurationSeconds,
        string Focus, double? IntensityFactor, string? Difficulty, double? EstimatedTss)
    {
        public WorkoutPickerOption Option => new("hub", Id, Version, Name, DurationSeconds, Focus, EstimatedTss);
    }
}
