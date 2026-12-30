using CoreGrind.Core.Activities;
using CoreGrind.Core.Workouts;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Plans;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Plans;

internal sealed record CalendarLinkChoice(Guid? EntryId, int? Revision);
internal sealed record CalendarResolveEntry(DateOnly? LocalStartDate, string? CalendarMatchState);
internal sealed record CalendarLinkEntry(Guid Id, int Revision, string Name, DateOnly Date, string? PlanName);
internal sealed record CalendarLinkStatus(string State, DateOnly? LocalStartDate,
    CalendarLinkEntry? Entry, CalendarLinkEntry[] Candidates);

internal static class ActivityCalendarLink
{
    internal const string Pending = "pending";
    private const string Confirm = "confirm";
    private const string Choice = "choice";
    private const string Linked = "linked";
    internal const string Unplanned = "unplanned";
    private const string Declined = "declined";

    public static async Task<DateOnly> StartDate(ActivitySnapshot snapshot, string owner, AccountDbContext db,
        CancellationToken cancellation) =>
        LocalDate(snapshot.StartedAtUtc!.Value, snapshot.TimeZone ?? await ProfileZone(db, owner, cancellation));

    /// <summary>
    /// Sets the local start date on rides saved before it was recorded, so they appear on their calendar day.
    /// Runs once after startup; the rides stay unlinked from the calendar.
    /// </summary>
    public static async Task<int> BackfillStartDates(AccountDbContext db, CancellationToken cancellation)
    {
        var updated = 0;
        while (true)
        {
            var batch = await db.Activities.AsNoTracking().Where(activity => activity.LocalStartDate == null)
                .OrderBy(activity => activity.UserId).ThenBy(activity => activity.Id)
                .Select(activity => new { activity.UserId, activity.Id, activity.StartedAtUtc, activity.RecordingJson })
                .Take(200).ToListAsync(cancellation);
            if (batch.Count == 0) return updated;
            foreach (var ride in batch)
            {
                string? zoneId = null;
                try { zoneId = ActivityRules.Read(ride.RecordingJson).Snapshot.TimeZone; }
                catch (Exception exception) when (exception is not OperationCanceledException) { }
                var date = LocalDate(ride.StartedAtUtc, zoneId ?? await ProfileZone(db, ride.UserId, cancellation));
                updated += await db.Activities
                    .Where(activity => activity.UserId == ride.UserId && activity.Id == ride.Id && activity.LocalStartDate == null)
                    .ExecuteUpdateAsync(setters => setters.SetProperty(activity => activity.LocalStartDate, date), cancellation);
            }
        }
    }

    private static Task<string?> ProfileZone(AccountDbContext db, string owner, CancellationToken cancellation) =>
        db.RiderProfiles.AsNoTracking().Where(profile => profile.UserId == owner)
            .Select(profile => profile.Values.TimeZone).SingleOrDefaultAsync(cancellation);

    private static DateOnly LocalDate(DateTimeOffset startedAtUtc, string? zoneId)
    {
        var zone = zoneId is not null && TimeZoneInfo.TryFindSystemTimeZoneById(zoneId, out var savedZone)
            ? savedZone : TimeZoneInfo.Utc;
        return DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(startedAtUtc, zone).DateTime);
    }

    public static async Task Resolve(Guid id, string owner, ActivitySnapshot snapshot, AccountDbContext db,
        CancellationToken cancellation)
    {
        await using var tx = await db.Database.BeginTransactionAsync(cancellation);
        await CalendarSecurity.LockAsync(db, owner, cancellation);
        var activity = await db.Activities.Where(entry => entry.UserId == owner && entry.Id == id)
            .Select(entry => new CalendarResolveEntry(entry.LocalStartDate, entry.CalendarMatchState))
            .SingleAsync(cancellation);
        // The upload can be retried after a lost response or a failure between recording and matching.
        if (activity.CalendarMatchState != Pending) return;

        var endedEarly = snapshot.Status == "endedEarly";
        TrainingCalendarEntry? match = null;
        if (snapshot.CalendarEntryId is { } explicitId)
        {
            var requested = await Available(db, owner).SingleOrDefaultAsync(entry => entry.Id == explicitId, cancellation);
            if (requested is not null)
            {
                var workout = CalendarWorkouts.Selected(requested);
                if (SameIdentity(snapshot, workout) && workout.Version == snapshot.WorkoutRevision)
                    match = requested;
            }
        }
        if (endedEarly)
        {
            var matches = await EarlyMatches(db, owner, activity.LocalStartDate, snapshot, cancellation);
            await SetMatchState(db, owner, id, matches.Count == 0 ? Unplanned : Confirm, cancellation);
        }
        else if (match is not null)
        {
            await Link(db, owner, id, match, cancellation);
        }
        else
        {
            var candidates = await Candidates(db, owner, activity.LocalStartDate, cancellation);
            if (snapshot.CalendarEntryId is null)
            {
                var ids = IdentityMatches(snapshot, candidates);
                if (ids.Length == 1) match = ids[0];
                else if (ids.Length == 0 && snapshot.Workout is not null && candidates.Count > 0)
                    match = await StructuralMatch(db, snapshot.Workout, candidates, cancellation);
            }
            if (match is not null) await Link(db, owner, id, match, cancellation);
            else await SetMatchState(db, owner, id, candidates.Count == 0 ? Unplanned : Choice, cancellation);
        }

        await db.SaveChangesAsync(cancellation);
        await tx.CommitAsync(cancellation);
    }

    public static async Task<IResult> Status(Guid id, HttpContext context, AccountDbContext db,
        CancellationToken cancellation)
    {
        var owner = CalendarSecurity.Owner(context);
        var activity = await db.Activities.AsNoTracking()
            .Where(entry => entry.Id == id && entry.UserId == owner)
            .Select(entry => new { entry.CalendarMatchState, entry.LocalStartDate, entry.Status })
            .SingleOrDefaultAsync(cancellation);
        if (activity is null) return Results.NotFound();

        var state = activity.CalendarMatchState ?? Unplanned;
        if (state == Linked)
        {
            var entries = await Views(db, owner, await TrainingCalendarEndpoints.ForOwner(db, owner).AsNoTracking()
                .Where(entry => entry.ActivityId == id).ToListAsync(cancellation), cancellation);
            return Results.Ok(new CalendarLinkStatus(state, activity.LocalStartDate, entries.Single(), []));
        }
        if (state == Declined) return Results.Ok(new CalendarLinkStatus(Unplanned, activity.LocalStartDate, null, []));
        string? recordingJson = null;
        if (state is Confirm or Choice || state == Unplanned && activity.Status == "endedEarly")
            recordingJson = await db.Activities.AsNoTracking().Where(entry => entry.Id == id && entry.UserId == owner)
                .Select(entry => entry.RecordingJson).SingleOrDefaultAsync(cancellation);
        var snapshot = recordingJson is null ? null : ActivityRules.Read(recordingJson).Snapshot;
        if (state == Unplanned && snapshot?.Status == "endedEarly")
        {
            var matches = await EarlyMatches(db, owner, activity.LocalStartDate, snapshot, cancellation);
            if (matches.Count > 0)
                return Results.Ok(new CalendarLinkStatus(Confirm, activity.LocalStartDate, null,
                    await Views(db, owner, matches, cancellation)));
        }
        if (state == Confirm && snapshot is not null)
        {
            var matches = await EarlyMatches(db, owner, activity.LocalStartDate, snapshot, cancellation);
            return matches.Count == 0
                ? Results.Ok(new CalendarLinkStatus(Unplanned, activity.LocalStartDate, null, []))
                : Results.Ok(new CalendarLinkStatus(Confirm, activity.LocalStartDate, null,
                    await Views(db, owner, matches, cancellation)));
        }
        if (state != Choice) return Results.Ok(new CalendarLinkStatus(state, activity.LocalStartDate, null, []));

        var candidates = await Options(db, owner, activity.LocalStartDate, snapshot!, cancellation);
        return Results.Ok(new CalendarLinkStatus(state, activity.LocalStartDate, null,
            await Views(db, owner, candidates, cancellation)));
    }

    public static async Task<IResult> Choose(Guid id, CalendarLinkChoice request, HttpContext context,
        AccountDbContext db, CancellationToken cancellation)
    {
        var owner = CalendarSecurity.Owner(context);
        await using var tx = await db.Database.BeginTransactionAsync(cancellation);
        await CalendarSecurity.LockAsync(db, owner, cancellation);
        var activity = await db.Activities.SingleOrDefaultAsync(entry => entry.Id == id && entry.UserId == owner, cancellation);
        if (activity is null) return Results.NotFound();
        var snapshot = ActivityRules.Read(activity.RecordingJson).Snapshot;
        var isEarlyConfirmation = activity.CalendarMatchState == Confirm ||
            (activity.CalendarMatchState is null or Unplanned) && snapshot.Status == "endedEarly";
        if (isEarlyConfirmation)
        {
            if (request.EntryId is null)
            {
                activity.CalendarMatchState = Declined;
                await db.SaveChangesAsync(cancellation);
                await tx.CommitAsync(cancellation);
                return Results.NoContent();
            }
            var matches = await EarlyMatches(db, owner, activity.LocalStartDate, snapshot, cancellation);
            var candidateEntry = matches.SingleOrDefault(candidate => candidate.Id == request.EntryId && candidate.Revision == request.Revision);
            if (candidateEntry is null) return CalendarSecurity.Conflict("That workout no longer matches an available planned workout. Refresh to see the result.");
            Link(activity, candidateEntry);
            await db.SaveChangesAsync(cancellation);
            await tx.CommitAsync(cancellation);
            return Results.NoContent();
        }

        if (activity.CalendarMatchState != Choice)
        {
            if (activity.CalendarMatchState is Unplanned or Declined && request.EntryId is null) return Results.NoContent();
            if (activity.CalendarMatchState == Linked && request.EntryId is { } previous &&
                await TrainingCalendarEndpoints.ForOwner(db, owner)
                    .AnyAsync(entry => entry.Id == previous && entry.ActivityId == id, cancellation))
                return Results.NoContent();
            return CalendarSecurity.Conflict("The activity’s calendar link has already been resolved. Refresh to see the result.");
        }

        if (request.EntryId is { } selected)
        {
            var options = await Options(db, owner, activity.LocalStartDate,
                ActivityRules.Read(activity.RecordingJson).Snapshot, cancellation);
            var entry = options.SingleOrDefault(candidate => candidate.Id == selected && candidate.Revision == request.Revision);
            if (entry is null) return CalendarSecurity.Conflict("That calendar workout changed or is no longer available.");
            Link(activity, entry);
        }
        else activity.CalendarMatchState = Unplanned;

        await db.SaveChangesAsync(cancellation);
        await tx.CommitAsync(cancellation);
        return Results.NoContent();
    }

    private static async Task Link(AccountDbContext db, string owner, Guid id, TrainingCalendarEntry entry,
        CancellationToken cancellation)
    {
        entry.ActivityId = id;
        entry.Status = "completed";
        entry.Revision++;
        await SetMatchState(db, owner, id, Linked, cancellation);
    }

    private static void Link(ActivityEntry activity, TrainingCalendarEntry entry)
    {
        entry.ActivityId = activity.Id;
        entry.Status = "completed";
        entry.Revision++;
        activity.CalendarMatchState = Linked;
    }

    private static Task SetMatchState(AccountDbContext db, string owner, Guid id, string state,
        CancellationToken cancellation) => db.Activities.Where(activity => activity.UserId == owner && activity.Id == id)
        .ExecuteUpdateAsync(setters => setters.SetProperty(activity => activity.CalendarMatchState, state), cancellation);

    private static IQueryable<TrainingCalendarEntry> Available(AccountDbContext db, string owner) =>
        TrainingCalendarEndpoints.ForOwner(db, owner).Where(entry => entry.Status == "scheduled" && entry.ActivityId == null);

    private static async Task<List<TrainingCalendarEntry>> Candidates(AccountDbContext db, string owner,
        DateOnly? date, CancellationToken cancellation)
    {
        if (date is null) return [];
        var entries = await Available(db, owner).Where(entry => entry.ScheduledDate == date)
            .OrderBy(entry => entry.PlanId).ThenBy(entry => entry.Position).ThenBy(entry => entry.Id).ToListAsync(cancellation);
        return entries.Where(entry => CalendarWorkouts.Selected(entry).Kind != "outdoor").ToList();
    }

    private static async Task<IReadOnlyList<TrainingCalendarEntry>> Options(AccountDbContext db, string owner,
        DateOnly? localStartDate, ActivitySnapshot snapshot, CancellationToken cancellation)
    {
        var candidates = await Candidates(db, owner, localStartDate, cancellation);
        var ids = IdentityMatches(snapshot, candidates);
        return snapshot.CalendarEntryId is null && ids.Length > 0 ? ids : candidates;
    }

    private static async Task<List<TrainingCalendarEntry>> EarlyMatches(AccountDbContext db, string owner,
        DateOnly? localStartDate, ActivitySnapshot snapshot, CancellationToken cancellation)
    {
        if (snapshot.Workout is null) return [];
        if (snapshot.CalendarEntryId is { } explicitId)
        {
            var explicitEntry = await Available(db, owner).SingleOrDefaultAsync(entry => entry.Id == explicitId, cancellation);
            if (explicitEntry is not null && (SameIdentity(snapshot, CalendarWorkouts.Selected(explicitEntry)) ||
                await MatchesStructure(snapshot.Workout, explicitEntry, db, cancellation)))
                return [explicitEntry];
        }

        var candidates = await Candidates(db, owner, localStartDate, cancellation);
        var identity = IdentityMatches(snapshot, candidates);
        if (identity.Length > 0) return identity.ToList();
        return await StructuralMatches(db, snapshot.Workout, candidates, cancellation);
    }

    private static async Task<bool> MatchesStructure(WorkoutDocument workout, TrainingCalendarEntry candidate,
        AccountDbContext db, CancellationToken cancellation)
    {
        // Explicit calendar launches carry a snapshot of the workout, allowing a direct comparison without
        // relying on mutable library metadata.
        var selectedWorkout = CalendarWorkouts.Selected(candidate);
        var profile = await CalendarWorkouts.Profiles(db, [selectedWorkout], cancellation);
        var definition = selectedWorkout.Definition ?? profile.GetValueOrDefault(selectedWorkout);
        var target = definition.ValueKind != System.Text.Json.JsonValueKind.Undefined
            ? WorkoutJson.Read(definition.GetRawText()) : null;
        return target is not null && new WorkoutExecution(workout).Matches(new WorkoutExecution(target));
    }

    private static TrainingCalendarEntry[] IdentityMatches(ActivitySnapshot snapshot, IEnumerable<TrainingCalendarEntry> entries) =>
        entries.Where(entry => SameIdentity(snapshot, CalendarWorkouts.Selected(entry))).ToArray();

    private static bool SameIdentity(ActivitySnapshot snapshot, CalendarWorkout workout) =>
        workout.Id is { } id && (workout.Kind switch
        {
            "hub" => snapshot.HubWorkoutId == id,
            "personal" => snapshot.HubWorkoutId is null && snapshot.WorkoutId == id,
            _ => false,
        });

    private static async Task<TrainingCalendarEntry?> StructuralMatch(AccountDbContext db, WorkoutDocument workout,
        List<TrainingCalendarEntry> candidates, CancellationToken cancellation)
    {
        var matches = await StructuralMatches(db, workout, candidates, cancellation);
        return matches.Count == 1 ? matches[0] : null;
    }

    private static async Task<List<TrainingCalendarEntry>> StructuralMatches(AccountDbContext db, WorkoutDocument workout,
        List<TrainingCalendarEntry> candidates, CancellationToken cancellation)
    {
        var selected = candidates.Select(CalendarWorkouts.Selected).ToArray();
        var profiles = await CalendarWorkouts.Profiles(db, selected, cancellation);
        var execution = new WorkoutExecution(workout);
        var matches = new List<TrainingCalendarEntry>();
        for (var i = 0; i < selected.Length; i++)
        {
            var entry = selected[i];
            var definition = entry.Definition ?? profiles.GetValueOrDefault(entry);
            if (definition.ValueKind == System.Text.Json.JsonValueKind.Undefined ||
                WorkoutJson.Read(definition.GetRawText()) is not { } target ||
                !execution.Matches(new WorkoutExecution(target))) continue;
            matches.Add(candidates[i]);
        }
        return matches;
    }

    private static async Task<CalendarLinkEntry[]> Views(AccountDbContext db, string owner,
        IReadOnlyList<TrainingCalendarEntry> entries, CancellationToken cancellation)
    {
        var planIds = entries.Where(entry => entry.PlanId.HasValue).Select(entry => entry.PlanId!.Value).Distinct().ToArray();
        var plans = planIds.Length == 0 ? [] : await db.ActivatedTrainingPlans.AsNoTracking()
            .Where(plan => plan.UserId == owner && planIds.Contains(plan.Id))
            .ToDictionaryAsync(plan => plan.Id, plan => plan.Name, cancellation);
        return entries.Select(entry => new CalendarLinkEntry(entry.Id, entry.Revision,
            CalendarWorkouts.Selected(entry).Name, entry.ScheduledDate,
            entry.PlanId is { } plan ? plans.GetValueOrDefault(plan) : null)).ToArray();
    }
}
