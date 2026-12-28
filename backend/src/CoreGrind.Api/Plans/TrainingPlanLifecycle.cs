using CoreGrind.Core.Plans;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Plans;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Plans;

internal sealed record ActivePlanSession(Guid Id, DateOnly Date, string Name, double? DurationSeconds);
internal sealed record ActivePlanView(Guid Id, Guid HubPlanId, int HubPlanVersion, string Name, DateOnly StartDate,
    DateOnly EndDate, int WeekCount, int CurrentWeek, string? WeekFocus, string? WeekNote, int SessionCount,
    int CompletedSessionCount, int RemainingSessionCount, double[] WeekDayDurationSeconds, ActivePlanSession? Next);

/// <summary>The rider's single followed plan: status for the Plans page, the one-plan rule and abandoning.</summary>
internal static class TrainingPlanLifecycle
{
    public const string AlreadyFollowing = "You already follow a training plan. Abandon it before starting another.";

    public static DateOnly EndDate(ActivatedTrainingPlan plan) => EndDate(plan.StartDate, plan.WeekFocuses.Length);
    private static DateOnly EndDate(DateOnly start, int weeks) => start.AddDays(Math.Max(weeks, 1) * 7 - 1);

    /// <summary>True when a plan that has not ended yet (relative to the earlier of today and the new start) exists.</summary>
    public static async Task<bool> FollowsPlan(AccountDbContext db, string owner, DateOnly start, TimeProvider time,
        CancellationToken cancellation)
    {
        var today = await RiderToday(db, owner, time, cancellation);
        var from = start < today ? start : today;
        var plans = await db.ActivatedTrainingPlans.AsNoTracking().Where(plan => plan.UserId == owner)
            .Select(plan => new { plan.StartDate, plan.WeekFocuses }).ToListAsync(cancellation);
        return plans.Any(plan => EndDate(plan.StartDate, plan.WeekFocuses.Length) >= from);
    }

    internal static async Task<DateOnly> RiderToday(AccountDbContext db, string owner, TimeProvider time,
        CancellationToken cancellation)
    {
        var zoneId = await db.RiderProfiles.AsNoTracking().Where(profile => profile.UserId == owner)
            .Select(profile => profile.Values.TimeZone).SingleOrDefaultAsync(cancellation);
        var zone = zoneId is not null && TimeZoneInfo.TryFindSystemTimeZoneById(zoneId, out var saved)
            ? saved : TimeZoneInfo.Utc;
        return DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(time.GetUtcNow(), zone).DateTime);
    }

    public static async Task<IResult> Active(DateOnly today, HttpContext context, AccountDbContext db,
        CancellationToken cancellation)
    {
        var owner = CalendarSecurity.Owner(context);
        var plans = await db.ActivatedTrainingPlans.AsNoTracking().Where(plan => plan.UserId == owner)
            .OrderBy(plan => plan.StartDate).ThenBy(plan => plan.Id).ToListAsync(cancellation);
        var plan = plans.FirstOrDefault(item => EndDate(item) >= today);
        if (plan is null) return Results.Ok(new { plan = (ActivePlanView?)null });

        var entries = await TrainingCalendarEndpoints.ForOwner(db, owner).AsNoTracking()
            .Where(entry => entry.PlanId == plan.Id).ToListAsync(cancellation);
        var weekCount = Math.Max(plan.WeekFocuses.Length, 1);
        var currentWeek = today < plan.StartDate ? 0 : Math.Min((today.DayNumber - plan.StartDate.DayNumber) / 7 + 1, weekCount);
        var shownWeek = Math.Max(currentWeek, 1);
        var weekStart = plan.StartDate.AddDays((shownWeek - 1) * 7);
        var days = new double[7];
        foreach (var entry in entries.Where(entry => entry.Status != "skipped" &&
            entry.ScheduledDate >= weekStart && entry.ScheduledDate <= weekStart.AddDays(6)))
            days[entry.ScheduledDate.DayNumber - weekStart.DayNumber] += CalendarWorkouts.Selected(entry).DurationSeconds ?? 0;
        var next = entries.Where(entry => entry.Status == "scheduled" && entry.ScheduledDate >= today)
            .OrderBy(entry => entry.ScheduledDate).ThenBy(entry => entry.Position).ThenBy(entry => entry.Id)
            .Select(entry =>
            {
                var workout = CalendarWorkouts.Selected(entry);
                return new ActivePlanSession(entry.Id, entry.ScheduledDate, workout.Name, workout.DurationSeconds);
            }).FirstOrDefault();

        var json = await db.HubPlanRevisions.AsNoTracking().Where(revision => revision.Source == plan.Source &&
                revision.Id == plan.HubPlanId && revision.Version == plan.HubPlanVersion)
            .Select(revision => revision.EntryJson).SingleOrDefaultAsync(cancellation);
        var note = json is null ? null : HubPlanOutlines.Read(json).Weeks.ElementAtOrDefault(shownWeek - 1)?.Note;
        return Results.Ok(new
        {
            plan = new ActivePlanView(plan.Id, plan.HubPlanId, plan.HubPlanVersion, plan.Name, plan.StartDate,
                EndDate(plan), weekCount, currentWeek, plan.WeekFocuses.ElementAtOrDefault(shownWeek - 1), note,
                entries.Count, entries.Count(entry => entry.Status == "completed"),
                entries.Count(entry => entry.Status == "scheduled"), days, next),
        });
    }

    /// <summary>Irreversibly deletes the plan and all its calendar entries. Recorded rides stay and become unplanned.</summary>
    public static async Task<IResult> Abandon(Guid planId, HttpContext context, AccountDbContext db,
        CancellationToken cancellation)
    {
        var owner = CalendarSecurity.Owner(context);
        await using var tx = await db.Database.BeginTransactionAsync(cancellation);
        await CalendarSecurity.LockAsync(db, owner, cancellation);
        if (!await db.ActivatedTrainingPlans.AnyAsync(plan => plan.UserId == owner && plan.Id == planId, cancellation))
            return Results.NotFound();

        var plan = TrainingCalendarEndpoints.ForOwner(db, owner).Where(entry => entry.PlanId == planId);
        var rides = await plan.Where(entry => entry.ActivityId != null).Select(entry => entry.ActivityId!.Value)
            .ToListAsync(cancellation);
        var removed = await plan.ExecuteDeleteAsync(cancellation);
        if (rides.Count > 0)
            await db.Activities.Where(activity => activity.UserId == owner && rides.Contains(activity.Id))
                .ExecuteUpdateAsync(setters => setters.SetProperty(activity => activity.CalendarMatchState,
                    ActivityCalendarLink.Unplanned), cancellation);
        await db.ActivatedTrainingPlans.Where(item => item.UserId == owner && item.Id == planId)
            .ExecuteDeleteAsync(cancellation);
        await tx.CommitAsync(cancellation);
        return Results.Ok(new { removedSessions = removed });
    }
}
