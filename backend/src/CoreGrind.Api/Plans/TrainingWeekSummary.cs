using CoreGrind.Core.Activities;
using CoreGrind.Infrastructure.Plans;

namespace CoreGrind.Api.Plans;

internal sealed record WeekTotals(double ScheduledDurationSeconds, double ScheduledTss,
    int ScheduledTssCoveredSessions, int ScheduledSessionCount, double CompletedDurationSeconds,
    double CompletedTss, int CompletedTssCoveredActivities, int CompletedSessionCount,
    double RemainingDurationSeconds, int SkippedSessionCount);
internal sealed record CalendarWeekSummary(WeekTotals All, WeekTotals Plan, WeekTotals Own);
internal sealed record OriginalPlanWeekSummary(Guid PlanId, string PlanName, WeekTotals Totals);
internal sealed record WeekActual(TrainingCalendarEntry Entry, double DurationSeconds, double? Tss);
/// <summary>A completed ride with no calendar entry; it counts toward all and own totals, never plan totals.</summary>
internal sealed record UnplannedActual(double DurationSeconds, double? Tss);

internal static class TrainingWeekSummary
{
    public static CalendarWeekSummary Calendar(DateOnly weekStart, IReadOnlyCollection<TrainingCalendarEntry> entries,
        IReadOnlyCollection<WeekActual> actuals, IReadOnlyCollection<UnplannedActual>? unplanned = null)
    {
        unplanned ??= [];
        var weekEntries = entries.Where(entry => entry.ScheduledDate >= weekStart && entry.ScheduledDate <= weekStart.AddDays(6)).ToArray();
        return new(
            Totals(weekEntries, actuals, unplanned: unplanned),
            Totals(weekEntries.Where(entry => entry.PlanId.HasValue).ToArray(), actuals.Where(item => item.Entry.PlanId.HasValue).ToArray()),
            Totals(weekEntries.Where(entry => entry.PlanId is null).ToArray(), actuals.Where(item => item.Entry.PlanId is null).ToArray(),
                unplanned: unplanned));
    }

    public static OriginalPlanWeekSummary[] OriginalPlans(DateOnly weekStart,
        IReadOnlyCollection<ActivatedTrainingPlan> plans, IReadOnlyCollection<TrainingCalendarEntry> entries,
        IReadOnlyCollection<WeekActual> actuals)
    {
        var through = weekStart.AddDays(6);
        return plans.Select(plan =>
        {
            var original = entries.Where(entry => entry.PlanId == plan.Id && entry.OriginalDate >= weekStart && entry.OriginalDate <= through).ToArray();
            var completed = actuals.Where(item => item.Entry.PlanId == plan.Id).ToArray();
            if (original.Length == 0 && completed.Length == 0) return null;
            return new OriginalPlanWeekSummary(plan.Id, plan.Name, Totals(original, completed, originalSchedule: true));
        }).Where(summary => summary is not null).Select(summary => summary!).ToArray();
    }

    private static WeekTotals Totals(IReadOnlyCollection<TrainingCalendarEntry> entries,
        IReadOnlyCollection<WeekActual> actuals, bool originalSchedule = false,
        IReadOnlyCollection<UnplannedActual>? unplanned = null)
    {
        var scheduled = entries.Select(entry =>
        {
            var workout = originalSchedule ? CalendarWorkouts.Original(entry) : CalendarWorkouts.Selected(entry);
            return (Entry: entry, Workout: workout);
        }).ToArray();
        var completed = actuals.Select(item => new UnplannedActual(item.DurationSeconds, item.Tss))
            .Concat(unplanned ?? []).ToArray();
        return new(
            scheduled.Sum(item => item.Workout.DurationSeconds ?? 0),
            scheduled.Sum(item => item.Workout.EstimatedTss ?? 0),
            scheduled.Count(item => item.Workout.EstimatedTss.HasValue),
            scheduled.Length,
            completed.Sum(item => item.DurationSeconds),
            completed.Sum(item => item.Tss ?? 0),
            completed.Count(item => item.Tss.HasValue),
            completed.Length,
            scheduled.Where(item => item.Entry.Status == "scheduled").Sum(item => item.Workout.DurationSeconds ?? 0),
            entries.Count(entry => entry.Status == "skipped"));
    }
}
