using CoreGrind.Core.Plans;

namespace CoreGrind.Core.Tests;

public sealed class HubPlanOutlineTests
{
    private static readonly Guid Easy = Guid.Parse("20000000-0000-4000-8000-000000000001");
    private static readonly Guid Hard = Guid.Parse("20000000-0000-4000-8000-000000000002");
    private static readonly Guid NoTss = Guid.Parse("20000000-0000-4000-8000-000000000003");

    internal const string Entry = """
        {
          "catalogSchemaVersion": 1, "type": "plan", "id": "10000000-0000-4000-8000-000000000001", "version": 3,
          "status": "current", "contentHash": "sha256:0000000000000000000000000000000000000000000000000000000000000000",
          "publishedAt": "2026-12-01T10:00:00Z",
          "attribution": { "author": "CoreGrind synthetic fixtures", "license": "CC-BY-SA-4.0" },
          "plan": {
            "schemaVersion": 1, "name": "Synthetic base", "description": "Three weeks of base work.",
            "blocks": [
              { "phase": "base", "name": "Foundation", "weeks": [
                { "focus": "endurance", "note": "Settle in", "sessions": [
                  { "sessionId": "40000000-0000-4000-8000-000000000003", "dayOfWeek": 6,
                    "workout": { "id": "20000000-0000-4000-8000-000000000002", "version": 1 } },
                  { "sessionId": "40000000-0000-4000-8000-000000000001", "dayOfWeek": 2,
                    "workout": { "id": "20000000-0000-4000-8000-000000000001", "version": 1 }, "note": "Easy spin" }
                ] },
                { "sessions": [
                  { "sessionId": "40000000-0000-4000-8000-000000000004", "dayOfWeek": 2,
                    "workout": { "id": "20000000-0000-4000-8000-000000000003", "version": 2 } },
                  { "sessionId": "40000000-0000-4000-8000-000000000005", "dayOfWeek": 4,
                    "workout": { "id": "20000000-0000-4000-8000-000000000001", "version": 1 } },
                  { "sessionId": "40000000-0000-4000-8000-000000000006", "dayOfWeek": 6,
                    "workout": { "id": "20000000-0000-4000-8000-000000000002", "version": 1 } }
                ] }
              ] },
              { "phase": "recovery", "weeks": [ { "focus": "rest", "sessions": [] } ] }
            ]
          }
        }
        """;

    internal static Dictionary<HubRevisionKey, PlanWorkoutMetrics> Workouts() => new()
    {
        [new(Easy, 1)] = new("Easy", 1800, 18, 0.6, "endurance", "easy"),
        [new(Hard, 1)] = new("Hard", 3600, 80, 0.89, "threshold", "hard"),
        [new(NoTss, 2)] = new("Grade only", 2700, null, null, "endurance", "moderate"),
    };

    [Fact]
    public void Read_keeps_blocks_numbered_weeks_attribution_and_sessions_in_weekday_order()
    {
        var outline = HubPlanOutlines.Read(Entry);

        Assert.Equal("Synthetic base", outline.Name);
        Assert.Equal("Three weeks of base work.", outline.Description);
        Assert.Equal("CoreGrind synthetic fixtures", outline.Author);
        Assert.Equal("CC-BY-SA-4.0", outline.License);
        Assert.Equal(new DateTimeOffset(2026, 12, 1, 10, 0, 0, TimeSpan.Zero), outline.PublishedAt);
        Assert.Equal(3, outline.WeekCount);
        Assert.Equal(["Foundation", null], outline.Blocks.Select(block => block.Name));
        Assert.Equal(["base", "recovery"], outline.Blocks.Select(block => block.Phase));
        Assert.Equal([1, 2, 3], outline.Weeks.Select(week => week.Number));
        var first = outline.Weeks.First();
        Assert.Equal(("endurance", "Settle in"), (first.Focus, first.Note));
        Assert.Equal([2, 6], first.Sessions.Select(session => session.DayOfWeek));
        Assert.Equal("Easy spin", first.Sessions[0].Note);
        Assert.Equal(new HubRevisionKey(NoTss, 2), outline.Weeks.ElementAt(1).Sessions[0].Workout);
    }

    [Fact]
    public void Summary_averages_over_all_weeks_and_ranges_over_weeks_with_sessions()
    {
        var summary = HubPlanOutlines.Summarize(HubPlanOutlines.Read(Entry), Workouts());

        Assert.Equal(3, summary.WeekCount);
        Assert.Equal(5, summary.SessionCount);
        Assert.Equal((2, 3), (summary.MinSessionsPerWeek, summary.MaxSessionsPerWeek));
        Assert.Equal(5 / 3.0, summary.AverageSessionsPerWeek, 6);
        Assert.Equal(5400, summary.MinWeeklyDurationSeconds);
        Assert.Equal(8100, summary.MaxWeeklyDurationSeconds);
        Assert.Equal(13500 / 3.0, summary.AverageWeeklyDurationSeconds, 6);
        Assert.Equal((98 + 98) / 3.0, summary.AverageWeeklyTss!.Value, 6);
        Assert.False(summary.TssComplete);
        Assert.Equal([0, 4500 / 3.0, 0, 1800 / 3.0, 0, 7200 / 3.0, 0], summary.AverageDayDurationSeconds);
        // Tuesday's ungraded session counts towards time but not towards how hard the day is.
        Assert.Equal([null, 0.6, null, 0.6, null, 0.89, null], summary.AverageDayIntensityFactor);
    }

    [Fact]
    public void Day_intensity_is_weighted_by_session_time()
    {
        var workouts = Workouts();
        workouts[new(NoTss, 2)] = workouts[new(NoTss, 2)] with { IntensityFactor = 0.8 };
        var summary = HubPlanOutlines.Summarize(HubPlanOutlines.Read(Entry), workouts);

        Assert.Equal((0.6 * 1800 + 0.8 * 2700) / 4500, summary.AverageDayIntensityFactor[1]!.Value, 6);
    }

    [Fact]
    public void Week_totals_mark_missing_tss_and_keep_rest_weeks_empty()
    {
        var outline = HubPlanOutlines.Read(Entry);
        var weeks = outline.Weeks.Select(week => HubPlanOutlines.WeekTotals(week, Workouts())).ToArray();

        Assert.Equal(new PlanWeekTotals(2, 5400, 98, true), weeks[0]);
        Assert.Equal(new PlanWeekTotals(3, 8100, 98, false), weeks[1]);
        Assert.Equal(new PlanWeekTotals(0, 0, null, true), weeks[2]);
    }

    [Fact]
    public void Summary_without_any_tss_reports_it_unavailable()
    {
        var workouts = Workouts().ToDictionary(pair => pair.Key, pair => pair.Value with { EstimatedTss = null });
        var summary = HubPlanOutlines.Summarize(HubPlanOutlines.Read(Entry), workouts);

        Assert.Null(summary.AverageWeeklyTss);
        Assert.False(summary.TssComplete);
    }
}
