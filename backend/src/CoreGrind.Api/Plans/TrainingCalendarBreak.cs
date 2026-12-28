using System.Security.Cryptography;
using System.Text.Json;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Plans;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Plans;

internal sealed record PlanBreakRequest(DateOnly? From, DateOnly? Through, string? Action, string? PreviewToken);
internal sealed record BreakChange(Guid Id, int Revision, string Workout, DateOnly From, DateOnly? To);
internal sealed record BreakOverlapEntry(Guid Id, int Revision, string Workout, bool Moving);
internal sealed record BreakOverlap(DateOnly Date, IReadOnlyList<BreakOverlapEntry> Entries);
internal sealed record BreakPreview(int Days, IReadOnlyList<BreakChange> Changes, IReadOnlyList<BreakOverlap> Overlaps);

internal static class TrainingCalendarBreak
{
    public static async Task<IResult> Preview(Guid planId, PlanBreakRequest request, HttpContext context,
        AccountDbContext db, CancellationToken cancellation)
    {
        if (Parse(request) is not { } range) return InvalidRange();
        var owner = CalendarSecurity.Owner(context);
        if (!await OwnsPlan(db, owner, planId, cancellation)) return Results.NotFound();
        var (_, preview) = await Build(db, owner, planId, range, cancellation);
        return preview is null ? Overflow() : Results.Ok(new
        {
            preview.Days, preview.Changes, preview.Overlaps, previewToken = Token(planId, range, preview),
        });
    }

    public static async Task<IResult> Confirm(Guid planId, PlanBreakRequest request, HttpContext context,
        AccountDbContext db, CancellationToken cancellation)
    {
        if (Parse(request) is not { } range) return InvalidRange();
        var owner = CalendarSecurity.Owner(context);
        await using var tx = await db.Database.BeginTransactionAsync(cancellation);
        await CalendarSecurity.LockAsync(db, owner, cancellation);
        if (!await OwnsPlan(db, owner, planId, cancellation)) return Results.NotFound();
        var (affected, preview) = await Build(db, owner, planId, range, cancellation);
        if (preview is null) return Overflow();
        if (request.PreviewToken != Token(planId, range, preview))
            return CalendarSecurity.Conflict("The calendar changed. Preview the break again before confirming.");
        foreach (var entry in affected)
        {
            if (range.Shift) entry.ScheduledDate = entry.ScheduledDate.AddDays(range.Days);
            else entry.Status = "skipped";
            entry.Revision++;
        }
        await db.SaveChangesAsync(cancellation);
        await tx.CommitAsync(cancellation);
        return Results.Ok(new { changed = affected.Count });
    }

    private static async Task<(List<TrainingCalendarEntry> Entries, BreakPreview? Preview)> Build(AccountDbContext db,
        string owner, Guid planId, BreakRange range, CancellationToken cancellation)
    {
        var scheduled = TrainingCalendarEndpoints.ForOwner(db, owner).Where(entry => entry.Status == "scheduled");
        var affected = await scheduled.Where(entry => entry.PlanId == planId && entry.ScheduledDate >= range.From &&
                (range.Shift || entry.ScheduledDate <= range.Through))
            .OrderBy(entry => entry.ScheduledDate).ThenBy(entry => entry.Position).ThenBy(entry => entry.Id)
            .ToListAsync(cancellation);
        if (range.Shift && affected.Any(entry => entry.ScheduledDate.DayNumber > DateOnly.MaxValue.DayNumber - range.Days))
            return (affected, null);
        var changes = affected.Select(entry => new BreakChange(entry.Id, entry.Revision,
            CalendarWorkouts.Selected(entry).Name, entry.ScheduledDate,
            range.Shift ? entry.ScheduledDate.AddDays(range.Days) : null)).ToArray();
        if (!range.Shift || changes.Length == 0) return (affected, new(range.Days, changes, []));

        var destinations = changes.Select(change => change.To!.Value).Distinct().ToArray();
        var moved = affected.Select(entry => entry.Id).ToHashSet();
        var stationary = await scheduled.AsNoTracking().Where(entry => destinations.Contains(entry.ScheduledDate) &&
            !moved.Contains(entry.Id)).ToListAsync(cancellation);
        var overlaps = changes.Select(change => (Date: change.To!.Value,
                Entry: new BreakOverlapEntry(change.Id, change.Revision, change.Workout, true)))
            .Concat(stationary.Select(entry => (Date: entry.ScheduledDate,
                Entry: new BreakOverlapEntry(entry.Id, entry.Revision, CalendarWorkouts.Selected(entry).Name, false))))
            .GroupBy(item => item.Date).Where(group => group.Count() > 1).OrderBy(group => group.Key)
            .Select(group => new BreakOverlap(group.Key, group.Select(item => item.Entry).OrderBy(entry => entry.Id).ToArray()))
            .ToArray();
        return (affected, new(range.Days, changes, overlaps));
    }

    private static BreakRange? Parse(PlanBreakRequest request) =>
        request.From is { } from && request.Through is { } through && through >= from &&
        request.Action is "shift" or "skip" ? new(from, through, request.Action == "shift") : null;

    private static Task<bool> OwnsPlan(AccountDbContext db, string owner, Guid planId, CancellationToken cancellation) =>
        db.ActivatedTrainingPlans.AnyAsync(plan => plan.Id == planId && plan.UserId == owner, cancellation);

    private static string Token(Guid planId, BreakRange range, BreakPreview preview) =>
        Convert.ToHexStringLower(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { planId, range, preview })));

    private static IResult InvalidRange() => CalendarSecurity.Invalid("Choose the first and last day of the break and an action.");
    private static IResult Overflow() => CalendarSecurity.Invalid("The shifted sessions would exceed the calendar date range.");

    private sealed record BreakRange(DateOnly From, DateOnly Through, bool Shift)
    {
        public int Days => Through.DayNumber - From.DayNumber + 1;
    }
}
