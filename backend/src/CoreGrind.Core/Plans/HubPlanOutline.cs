using System.Text.Json;

namespace CoreGrind.Core.Plans;

public sealed record PlanOutlineSession(Guid SessionId, int DayOfWeek, HubRevisionKey Workout, string? Note);
public sealed record PlanOutlineWeek(int Number, string? Note, string? Focus, IReadOnlyList<PlanOutlineSession> Sessions);
public sealed record PlanOutlineBlock(string? Name, string Phase, IReadOnlyList<PlanOutlineWeek> Weeks);

public sealed record PlanOutline(string Name, string? Description, string Author, string License,
    DateTimeOffset? PublishedAt, IReadOnlyList<PlanOutlineBlock> Blocks)
{
    public IEnumerable<PlanOutlineWeek> Weeks => Blocks.SelectMany(block => block.Weeks);
    public int WeekCount => Blocks.Sum(block => block.Weeks.Count);
}

/// <summary>Catalog values of one exact workout revision used by a plan.</summary>
public sealed record PlanWorkoutMetrics(string Name, double DurationSeconds, double? EstimatedTss,
    double? IntensityFactor, string? Focus, string? Difficulty);

public sealed record PlanWeekTotals(int SessionCount, double DurationSeconds, double? Tss, bool TssComplete);

/// <summary>
/// Rider-facing totals for one plan revision. Durations are seconds; day values run Monday to Sunday. A day's
/// intensity factor is the time-weighted average over its sessions that report one, or null when none do.
/// </summary>
public sealed record PlanSummary(int WeekCount, int SessionCount, int MinSessionsPerWeek, int MaxSessionsPerWeek,
    double AverageSessionsPerWeek, double MinWeeklyDurationSeconds, double MaxWeeklyDurationSeconds,
    double AverageWeeklyDurationSeconds, double? AverageWeeklyTss, bool TssComplete,
    double[] AverageDayDurationSeconds, double?[] AverageDayIntensityFactor);

/// <summary>Reads plans that already passed <see cref="HubPlanExport.Read"/> and derives their display totals.</summary>
public static class HubPlanOutlines
{
    public static PlanOutline Read(string entryJson)
    {
        using var document = JsonDocument.Parse(entryJson);
        var entry = document.RootElement;
        var plan = entry.GetProperty("plan");
        var attribution = entry.GetProperty("attribution");
        var number = 0;
        var blocks = plan.GetProperty("blocks").EnumerateArray().Select(block => new PlanOutlineBlock(
            Text(block, "name"), block.GetProperty("phase").GetString()!,
            block.GetProperty("weeks").EnumerateArray().Select(week => new PlanOutlineWeek(++number,
                Text(week, "note"), Text(week, "focus"),
                week.GetProperty("sessions").EnumerateArray().Select(session =>
                {
                    var workout = session.GetProperty("workout");
                    return new PlanOutlineSession(session.GetProperty("sessionId").GetGuid(),
                        session.GetProperty("dayOfWeek").GetInt32(),
                        new HubRevisionKey(workout.GetProperty("id").GetGuid(), workout.GetProperty("version").GetInt32()),
                        Text(session, "note"));
                }).OrderBy(session => session.DayOfWeek).ToArray())).ToArray())).ToArray();
        DateTimeOffset? published = entry.TryGetProperty("publishedAt", out var value) &&
            value.ValueKind == JsonValueKind.String ? value.GetDateTimeOffset() : null;
        return new(plan.GetProperty("name").GetString()!, Text(plan, "description"),
            attribution.GetProperty("author").GetString()!, attribution.GetProperty("license").GetString()!,
            published, blocks);
    }

    public static PlanWeekTotals WeekTotals(PlanOutlineWeek week,
        IReadOnlyDictionary<HubRevisionKey, PlanWorkoutMetrics> workouts)
    {
        var metrics = week.Sessions.Select(session => workouts[session.Workout]).ToArray();
        var withTss = metrics.Where(item => item.EstimatedTss.HasValue).ToArray();
        return new(metrics.Length, metrics.Sum(item => item.DurationSeconds),
            withTss.Length == 0 ? null : withTss.Sum(item => item.EstimatedTss!.Value),
            withTss.Length == metrics.Length);
    }

    public static PlanSummary Summarize(PlanOutline outline,
        IReadOnlyDictionary<HubRevisionKey, PlanWorkoutMetrics> workouts)
    {
        var weeks = outline.Weeks.ToArray();
        var totals = weeks.Select(week => WeekTotals(week, workouts)).ToArray();
        // Rest weeks would make every range start at zero, so ranges describe weeks that contain sessions.
        var training = totals.Where(week => week.SessionCount > 0).ToArray();
        var days = new double[7];
        var weightedIntensity = new double[7];
        var intensitySeconds = new double[7];
        foreach (var session in weeks.SelectMany(week => week.Sessions))
        {
            var workout = workouts[session.Workout];
            var day = session.DayOfWeek - 1;
            days[day] += workout.DurationSeconds;
            if (workout.IntensityFactor is not { } intensity || workout.DurationSeconds <= 0) continue;
            weightedIntensity[day] += intensity * workout.DurationSeconds;
            intensitySeconds[day] += workout.DurationSeconds;
        }
        var count = Math.Max(weeks.Length, 1);
        var tssWeeks = totals.Where(week => week.Tss.HasValue).ToArray();
        return new(weeks.Length, totals.Sum(week => week.SessionCount),
            training.Length == 0 ? 0 : training.Min(week => week.SessionCount),
            training.Length == 0 ? 0 : training.Max(week => week.SessionCount),
            totals.Sum(week => week.SessionCount) / (double)count,
            training.Length == 0 ? 0 : training.Min(week => week.DurationSeconds),
            training.Length == 0 ? 0 : training.Max(week => week.DurationSeconds),
            totals.Sum(week => week.DurationSeconds) / count,
            tssWeeks.Length == 0 ? null : tssWeeks.Sum(week => week.Tss!.Value) / count,
            totals.All(week => week.TssComplete),
            days.Select(day => day / count).ToArray(),
            Enumerable.Range(0, 7).Select(day => intensitySeconds[day] > 0
                ? weightedIntensity[day] / intensitySeconds[day] : (double?)null).ToArray());
    }

    private static string? Text(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
}
