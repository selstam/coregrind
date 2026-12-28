using System.Security.Claims;
using System.Text.Json;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Plans;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Plans;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Plans;

internal sealed record ActivatePlanRequest(Guid ActivationId, DateOnly? StartDate);
internal sealed record AddCalendarWorkout(Guid EntryId, DateOnly? Date, CalendarWorkoutChoice? Workout);
internal sealed record MoveCalendarWorkout(int Revision, DateOnly? Date);
internal sealed record SwapCalendarWorkouts(int Revision, Guid OtherId, int OtherRevision);
internal sealed record ReplaceCalendarWorkout(int Revision, CalendarWorkoutChoice? Workout);
internal sealed record RemoveCalendarWorkout(int Revision);
internal sealed record ActivatedPlanView(Guid Id, Guid HubPlanId, int HubPlanVersion, string Name, DateOnly StartDate,
    string?[] WeekFocuses);
internal sealed record CalendarEntryView(Guid Id, int Revision, Guid? PlanId, Guid? PlanSessionId, DateOnly OriginalDate,
    DateOnly Date, string Status, CalendarWorkoutView OriginalWorkout, CalendarWorkoutView Workout,
    bool IsReplacement, int? ProfileKey, Guid? ActivityId, bool Missed);

/// <summary>A saved ride that is not linked to a calendar entry, shown on the local date it started.</summary>
internal sealed record CalendarRideView(Guid Id, DateOnly Date, DateTimeOffset StartedAtUtc, string Name, string Origin,
    double DurationSeconds, double? Tss);

internal static class CalendarSecurity
{
    public static string Owner(HttpContext context) => context.User.FindFirstValue(ClaimTypes.NameIdentifier)!;

    public static async ValueTask<object?> AuthorizeWrite(EndpointFilterInvocationContext invocation,
        EndpointFilterDelegate next)
    {
        var context = invocation.HttpContext;
        if (HttpMethods.IsGet(context.Request.Method)) return await next(invocation);
        try { await context.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(context); }
        catch (AntiforgeryValidationException) { return Invalid("Security check failed. Refresh and try again."); }
        if (context.Request.Headers["X-CoreGrind-Owner"] != Owner(context))
            return Conflict("The signed-in account changed. Return to the original account before editing its calendar.");
        return await next(invocation);
    }

    public static Task LockAsync(AccountDbContext db, string owner, CancellationToken cancellation) =>
        db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({owner}, 726004))",
            cancellation);

    public static IResult Invalid(string message) => Results.Problem(statusCode: 400, title: message);
    public static IResult Conflict(string message = "The calendar changed. Reload the week and try again.") =>
        Results.Problem(statusCode: 409, title: message);
}

internal static class TrainingCalendarEndpoints
{
    public const string Path = "/api/v1/training-calendar";

    public static void MapTrainingCalendar(this WebApplication app)
    {
        var calendar = app.MapGroup(Path).RequireAuthorization().WithTags("Training calendar")
            .AddEndpointFilter(CalendarSecurity.AuthorizeWrite);
        calendar.MapGet("/", Week);
        calendar.MapGet("/entries/{id:guid}", EntryDate);
        calendar.MapGet("/next-planned-ride", NextPlannedRide);
        calendar.MapGet("/active-plan", TrainingPlanLifecycle.Active);
        calendar.MapGet("/workouts", CalendarWorkouts.Picker);
        calendar.MapGet("/entries/{id:guid}/replacements", CalendarWorkouts.Replacements);
        calendar.MapPost("/entries", Add);
        calendar.MapPost("/entries/{id:guid}/move", Move);
        calendar.MapPost("/entries/{id:guid}/swap", Swap);
        calendar.MapPost("/entries/{id:guid}/replace", Replace);
        calendar.MapPost("/entries/{id:guid}/remove", Remove);
        calendar.MapPost("/plans/{planId:guid}/break/preview", TrainingCalendarBreak.Preview);
        calendar.MapPost("/plans/{planId:guid}/break/confirm", TrainingCalendarBreak.Confirm);
        calendar.MapPost("/plans/{planId:guid}/abandon", TrainingPlanLifecycle.Abandon);

        var subscriptions = app.MapGroup(Path + "/subscriptions").RequireAuthorization().WithTags("Training calendar");
        subscriptions.AddEndpointFilter(CalendarSecurity.AuthorizeWrite);
        subscriptions.MapGet("/", CalendarSubscriptions.Status);
        subscriptions.MapPost("/enable", CalendarSubscriptions.Enable);
        subscriptions.MapPost("/regenerate", CalendarSubscriptions.Regenerate);
        subscriptions.MapPost("/disable", CalendarSubscriptions.Disable);
        app.MapGet(Path + "/subscriptions/feed/{token}", CalendarSubscriptions.Feed)
            .AllowAnonymous().WithTags("Training calendar").RequireRateLimiting("calendar-feed");
    }

    private static async Task<IResult> EntryDate(Guid id, HttpContext context, AccountDbContext db,
        CancellationToken cancellation)
    {
        var owner = CalendarSecurity.Owner(context);
        var result = await ForOwner(db, owner).AsNoTracking()
            .Where(item => item.Id == id && item.Status != "cancelled")
            .Select(item => new { item.Id, Date = item.ScheduledDate }).SingleOrDefaultAsync(cancellation);
        return result is null ? Results.NotFound() : Results.Ok(result);
    }

    public static async Task<IResult> Activate(Guid id, int version, ActivatePlanRequest request, HttpContext context,
        AccountDbContext db, HubSource source, TimeProvider time, CancellationToken cancellation)
    {
        if (request.ActivationId == Guid.Empty || request.StartDate is not { DayOfWeek: DayOfWeek.Monday } start)
            return CalendarSecurity.Invalid("Choose a Monday as the plan start date.");

        var owner = CalendarSecurity.Owner(context);
        await using var tx = await db.Database.BeginTransactionAsync(cancellation);
        await CalendarSecurity.LockAsync(db, owner, cancellation);
        await LibraryReadiness.LockAsync(db, cancellation);
        var existing = await db.ActivatedTrainingPlans.AsNoTracking().SingleOrDefaultAsync(plan =>
            plan.Id == request.ActivationId, cancellation);
        if (existing is not null)
            return existing.UserId == owner && existing.Source == source.Key && existing.HubPlanId == id &&
                existing.HubPlanVersion == version && existing.StartDate == start
                ? Results.Ok(View(existing)) : CalendarSecurity.Conflict();
        if (await TrainingPlanLifecycle.FollowsPlan(db, owner, start, time, cancellation))
            return CalendarSecurity.Conflict(TrainingPlanLifecycle.AlreadyFollowing);

        var readiness = await LibraryReadiness.Rows(db, source.Key)
            .SingleOrDefaultAsync(row => row.Id == id && row.Version == version, cancellation);
        if (readiness is null) return Results.NotFound();
        if (!readiness.CanActivate)
            return CalendarSecurity.Conflict(readiness.Issue ?? "The exact plan and workouts are not ready for activation.");

        var planJson = await db.HubPlanRevisions.Where(plan => plan.Source == source.Key && plan.Id == id &&
            plan.Version == version).Select(plan => plan.EntryJson!).SingleAsync(cancellation);
        var schedule = HubPlanExport.ReadSchedule(planJson);
        if (start.DayNumber + schedule.WeekFocuses.Length * 7 - 1 > DateOnly.MaxValue.DayNumber)
            return CalendarSecurity.Invalid("Choose a start date that fits the full plan in the calendar.");

        var workouts = (await PlanCatalogEndpoints.PlanWorkouts(db, source.Key, id, version).ToListAsync(cancellation))
            .ToDictionary(HubWorkouts.Key);
        var snapshots = workouts.ToDictionary(item => item.Key, item => CalendarWorkouts.Write(CalendarWorkouts.FromHub(item.Value)));
        var planInstance = new ActivatedTrainingPlan
        {
            Id = request.ActivationId, UserId = owner, Source = source.Key, HubPlanId = id, HubPlanVersion = version,
            Name = readiness.Name!, StartDate = start, WeekFocuses = schedule.WeekFocuses, CreatedAtUtc = time.GetUtcNow(),
        };
        db.ActivatedTrainingPlans.Add(planInstance);
        db.TrainingCalendarEntries.AddRange(schedule.Sessions.Select((session, position) => new TrainingCalendarEntry
        {
            Id = Guid.CreateVersion7(), UserId = owner, PlanId = planInstance.Id, PlanSessionId = session.Id,
            Position = position, OriginalDate = start.AddDays(session.DayOffset),
            ScheduledDate = start.AddDays(session.DayOffset), OriginalWorkoutJson = snapshots[session.Workout],
        }));
        await db.SaveChangesAsync(cancellation);
        await tx.CommitAsync(cancellation);
        return Results.Ok(View(planInstance));
    }

    private static async Task<IResult> NextPlannedRide(DateOnly from, HttpContext context, AccountDbContext db,
        CancellationToken cancellation)
    {
        var entry = await ForOwner(db, CalendarSecurity.Owner(context)).AsNoTracking()
            .Where(item => item.PlanId != null && item.Status == "scheduled" && item.ScheduledDate >= from)
            .OrderBy(item => item.ScheduledDate).ThenBy(item => item.PlanId).ThenBy(item => item.Position).ThenBy(item => item.Id)
            .FirstOrDefaultAsync(cancellation);
        if (entry is null) return Results.Ok(new { ride = (object?)null });

        var workout = CalendarWorkouts.Selected(entry);
        var profiles = await CalendarWorkouts.Profiles(db, [workout], cancellation);
        var definition = workout.Definition;
        if (definition is null && profiles.TryGetValue(workout, out var pinned)) definition = pinned;
        var plan = await db.ActivatedTrainingPlans.AsNoTracking().Where(item => item.Id == entry.PlanId)
            .Select(item => new { item.Name, item.StartDate, Weeks = item.WeekFocuses.Length }).SingleOrDefaultAsync(cancellation);
        // The plan week the session falls in now, which can differ from its authored week after a move.
        var planView = plan is null ? null : new
        {
            plan.Name, plan.Weeks,
            Week = Math.Clamp((entry.ScheduledDate.DayNumber - plan.StartDate.DayNumber) / 7 + 1, 1, Math.Max(plan.Weeks, 1)),
        };
        return Results.Ok(new { ride = new { entry.Id, Date = entry.ScheduledDate, Workout = workout.View, Definition = definition,
            Plan = planView } });
    }

    private static async Task<IResult> Week(DateOnly weekStart, HttpContext context, AccountDbContext db,
        TimeProvider time, CancellationToken cancellation)
    {
        if (weekStart.DayOfWeek != DayOfWeek.Monday || weekStart.DayNumber > DateOnly.MaxValue.DayNumber - 6)
            return CalendarSecurity.Invalid("Choose a Monday to view a calendar week.");
        var owner = CalendarSecurity.Owner(context);
        var through = weekStart.AddDays(6);
        var today = await TrainingPlanLifecycle.RiderToday(db, owner, time, cancellation);
        var entries = await ForOwner(db, owner).AsNoTracking()
            .Where(item => item.ScheduledDate >= weekStart && item.ScheduledDate <= through && item.Status != "cancelled")
            .OrderBy(item => item.ScheduledDate).ThenBy(item => item.PlanId).ThenBy(item => item.Position).ThenBy(item => item.Id)
            .ToListAsync(cancellation);
        var originalEntries = await ForOwner(db, owner).AsNoTracking()
            .Where(item => item.PlanId != null && item.OriginalDate >= weekStart && item.OriginalDate <= through)
            .ToListAsync(cancellation);
        var plans = await db.ActivatedTrainingPlans.AsNoTracking().Where(plan => plan.UserId == owner)
            .OrderByDescending(plan => plan.StartDate).ThenBy(plan => plan.Id).ToListAsync(cancellation);
        var savedActivities = await db.Activities.AsNoTracking().Where(activity => activity.UserId == owner &&
                activity.LocalStartDate >= weekStart && activity.LocalStartDate <= through)
            .Select(activity => new { activity.Id, activity.Name, activity.Origin, activity.StartedAtUtc,
                LocalStartDate = activity.LocalStartDate!.Value, activity.ActiveSeconds, activity.RecordingJson })
            .ToListAsync(cancellation);
        var linkedEntries = savedActivities.Count == 0 ? [] : await ForOwner(db, owner).AsNoTracking()
            .Where(entry => entry.ActivityId != null && savedActivities.Select(activity => activity.Id).Contains(entry.ActivityId.Value))
            .ToListAsync(cancellation);
        var actuals = savedActivities.Join(linkedEntries, activity => activity.Id, entry => entry.ActivityId,
                (activity, entry) => new WeekActual(entry, activity.ActiveSeconds,
                    ActivityTrainingLoad.TrainingStressScore(ActivityRules.Read(activity.RecordingJson))))
            .ToArray();
        // Rides without a calendar entry (free rides, other workouts, FIT imports) still belong on the day they started.
        var linkedIds = linkedEntries.Select(entry => entry.ActivityId!.Value).ToHashSet();
        var rides = savedActivities.Where(activity => !linkedIds.Contains(activity.Id))
            .OrderBy(activity => activity.StartedAtUtc).ThenBy(activity => activity.Id)
            .Select(activity => new CalendarRideView(activity.Id, activity.LocalStartDate, activity.StartedAtUtc,
                activity.Name, activity.Origin, activity.ActiveSeconds,
                ActivityTrainingLoad.TrainingStressScore(ActivityRules.Read(activity.RecordingJson))))
            .ToArray();
        var summaryEntries = entries.Concat(originalEntries).Concat(linkedEntries).DistinctBy(entry => entry.Id).ToArray();
        var selected = entries.Select(CalendarWorkouts.Selected).ToArray();
        var hubProfiles = await CalendarWorkouts.Profiles(db, selected, cancellation);
        var profiles = new List<JsonElement>();
        var profileKeys = new Dictionary<(string Kind, string? Source, Guid? Id, long? Version), int>();
        var cards = entries.Select((entry, index) =>
        {
            var workout = selected[index];
            var key = (workout.Kind, workout.Source, workout.Id, workout.Version);
            int? profileKey = null;
            if (profileKeys.TryGetValue(key, out var saved)) profileKey = saved;
            else if ((workout.Definition ?? hubProfiles.GetValueOrDefault(workout)) is
                { ValueKind: not JsonValueKind.Undefined } definition)
            {
                profileKey = profiles.Count;
                profileKeys.Add(key, profiles.Count);
                profiles.Add(definition);
            }
            return new CalendarEntryView(entry.Id, entry.Revision, entry.PlanId, entry.PlanSessionId,
                entry.OriginalDate, entry.ScheduledDate, entry.Status, CalendarWorkouts.Original(entry).View,
                workout.View, entry.ReplacementWorkoutJson is not null, profileKey, entry.ActivityId,
                CalendarAttendance.IsMissed(entry.Status, entry.ActivityId, entry.ScheduledDate, today));
        }).ToArray();
        var summary = TrainingWeekSummary.Calendar(weekStart, entries, actuals,
            rides.Select(ride => new UnplannedActual(ride.DurationSeconds, ride.Tss)).ToArray());
        var originalPlanWeeks = TrainingWeekSummary.OriginalPlans(weekStart, plans, summaryEntries, actuals);
        return Results.Ok(new { weekStart, entries = cards, rides, plans = plans.Select(View), profiles, summary, originalPlanWeeks });
    }

    private static async Task<IResult> Add(AddCalendarWorkout request, HttpContext context, AccountDbContext db,
        HubSource source, CancellationToken cancellation)
    {
        if (request.EntryId == Guid.Empty || request.Date is not { } date || request.Workout is not { } choice)
            return CalendarSecurity.Invalid("Choose a workout and calendar date.");
        var owner = CalendarSecurity.Owner(context);
        await using var tx = await db.Database.BeginTransactionAsync(cancellation);
        await CalendarSecurity.LockAsync(db, owner, cancellation);
        var existing = await db.TrainingCalendarEntries.AsNoTracking().SingleOrDefaultAsync(item =>
            item.Id == request.EntryId, cancellation);
        if (existing is not null)
        {
            if (existing.UserId != owner || existing.PlanId is not null || existing.OriginalDate != date)
                return CalendarSecurity.Conflict();
            var original = CalendarWorkouts.Original(existing);
            return original.Kind == choice.Kind && original.Id == choice.Id && original.Version == choice.Version &&
                (choice.Kind != "hub" || original.Source == source.Key) ? Results.Ok(new { existing.Id }) : CalendarSecurity.Conflict();
        }
        if (choice.Kind == "hub") await LibraryReadiness.LockAsync(db, cancellation);
        var workout = await CalendarWorkouts.Find(db, owner, source.Key, choice, cancellation);
        if (workout is null) return UnavailableWorkout();
        var entry = new TrainingCalendarEntry
        {
            Id = request.EntryId, UserId = owner, OriginalDate = date, ScheduledDate = date,
            OriginalWorkoutJson = CalendarWorkouts.Write(workout),
        };
        db.TrainingCalendarEntries.Add(entry);
        try { await db.SaveChangesAsync(cancellation); }
        catch (DbUpdateException exception) when (exception.InnerException is Npgsql.PostgresException
            { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation })
        {
            return CalendarSecurity.Conflict();
        }
        await tx.CommitAsync(cancellation);
        return Results.Ok(new { entry.Id });
    }

    private static Task<IResult> Move(Guid id, MoveCalendarWorkout request, HttpContext context, AccountDbContext db,
        CancellationToken cancellation) => request.Date is not { } date
        ? Task.FromResult(CalendarSecurity.Invalid("Choose a new calendar date."))
        : Edit(id, request.Revision, context, db, (entry, _) =>
        {
            entry.ScheduledDate = date;
            return Task.FromResult<IResult?>(null);
        }, cancellation);

    private static Task<IResult> Remove(Guid id, RemoveCalendarWorkout request, HttpContext context, AccountDbContext db,
        CancellationToken cancellation) => Edit(id, request.Revision, context, db, (entry, _) =>
        {
            entry.Status = entry.PlanId is null ? "cancelled" : "skipped";
            return Task.FromResult<IResult?>(null);
        }, cancellation);

    private static Task<IResult> Swap(Guid id, SwapCalendarWorkouts request, HttpContext context, AccountDbContext db,
        CancellationToken cancellation) => Edit(id, request.Revision, context, db, async (entry, owner) =>
        {
            if (id == request.OtherId) return CalendarSecurity.Invalid("Choose a different calendar entry.");
            var other = await ForOwner(db, owner).SingleOrDefaultAsync(item => item.Id == request.OtherId, cancellation);
            if (other is null) return Results.NotFound();
            if (other.Status != "scheduled" || other.Revision != request.OtherRevision) return CalendarSecurity.Conflict();
            (entry.ScheduledDate, other.ScheduledDate) = (other.ScheduledDate, entry.ScheduledDate);
            other.Revision++;
            return null;
        }, cancellation);

    private static Task<IResult> Replace(Guid id, ReplaceCalendarWorkout request, HttpContext context,
        AccountDbContext db, HubSource source, CancellationToken cancellation) =>
        Edit(id, request.Revision, context, db, async (entry, owner) =>
        {
            if (request.Workout is not { } choice) entry.ReplacementWorkoutJson = null;
            else
            {
                if (choice.Kind == "hub") await LibraryReadiness.LockAsync(db, cancellation);
                var workout = choice.Kind == "outdoor" ? new CalendarWorkout("outdoor", null, null, "Outdoor ride", null)
                    : await CalendarWorkouts.Find(db, owner, source.Key, choice, cancellation);
                if (workout is null) return UnavailableWorkout();
                var original = CalendarWorkouts.Original(entry);
                entry.ReplacementWorkoutJson = (original.Kind, original.Source, original.Id, original.Version) ==
                    (workout.Kind, workout.Source, workout.Id, workout.Version) ? null : CalendarWorkouts.Write(workout);
            }
            return null;
        }, cancellation);

    private static async Task<IResult> Edit(Guid id, int revision, HttpContext context, AccountDbContext db,
        Func<TrainingCalendarEntry, string, Task<IResult?>> apply, CancellationToken cancellation)
    {
        var owner = CalendarSecurity.Owner(context);
        await using var tx = await db.Database.BeginTransactionAsync(cancellation);
        await CalendarSecurity.LockAsync(db, owner, cancellation);
        var entry = await ForOwner(db, owner).SingleOrDefaultAsync(item => item.Id == id, cancellation);
        if (entry is null) return Results.NotFound();
        if (entry.Revision != revision || entry.Status != "scheduled") return CalendarSecurity.Conflict();
        if (await apply(entry, owner) is { } error) return error;
        entry.Revision++;
        await db.SaveChangesAsync(cancellation);
        await tx.CommitAsync(cancellation);
        return Results.NoContent();
    }

    internal static IQueryable<TrainingCalendarEntry> ForOwner(AccountDbContext db, string owner) =>
        db.TrainingCalendarEntries.Where(entry => entry.UserId == owner);

    private static ActivatedPlanView View(ActivatedTrainingPlan plan) =>
        new(plan.Id, plan.HubPlanId, plan.HubPlanVersion, plan.Name, plan.StartDate, plan.WeekFocuses);
    private static IResult UnavailableWorkout() => CalendarSecurity.Conflict("That workout revision is unavailable. Choose a workout again.");
}
