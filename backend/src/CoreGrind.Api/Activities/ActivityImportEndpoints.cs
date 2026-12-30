using System.Security.Cryptography;
using CoreGrind.Api.Plans;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Fitness;
using CoreGrind.Core.Profiles;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace CoreGrind.Api.Activities;

internal sealed record ImportOverlap(Guid Id, string Name, DateTimeOffset StartedAtUtc, DateTimeOffset EndedAtUtc);
internal sealed record ImportedActivity(Guid Id, long Revision, string Name, DateTimeOffset StartedAtUtc,
    DateTimeOffset EndedAtUtc, double ActiveSeconds, double? TrainingStressScore);

public static partial class ActivityEndpoints
{
    /// <summary>
    /// Imports a FIT activity file sent as the request body (ADR 0042). Identical content returns the
    /// existing ride. A ride that overlaps a saved one is rejected unless <paramref name="confirmOverlap"/> is true.
    /// </summary>
    private static async Task<IResult> Import(HttpContext context, AccountDbContext db, bool? confirmOverlap,
        CancellationToken ct)
    {
        if (context.Request.ContentLength is > ActivityFitImport.MaximumBytes) return TooLarge();
        byte[] bytes;
        using (var buffer = new MemoryStream())
        {
            var chunk = new byte[81920];
            int read;
            while ((read = await context.Request.Body.ReadAsync(chunk, ct)) > 0)
            {
                if (buffer.Length + read > ActivityFitImport.MaximumBytes) return TooLarge();
                buffer.Write(chunk, 0, read);
            }
            bytes = buffer.ToArray();
        }
        if (bytes.Length == 0) return Results.Problem(statusCode: 400, title: "Choose a FIT file to import.");

        var user = Owner(context);
        var hash = Convert.ToHexString(SHA256.HashData(bytes));
        if (await ExistingImport(db, user, hash, ct) is { } existing) return Imported(existing, duplicate: true);

        ImportedRide ride;
        try { ride = ActivityFitImport.Decode(bytes); }
        catch (FitImportException e) { return Results.Problem(statusCode: 400, title: e.Message); }

        var overlaps = (await db.Activities.AsNoTracking()
                .Where(a => a.UserId == user && a.StartedAtUtc < ride.EndedAtUtc && a.EndedAtUtc > ride.StartedAtUtc)
                .Select(a => new ImportOverlap(a.Id, a.Name, a.StartedAtUtc, a.EndedAtUtc))
                .ToListAsync(ct))
            .Where(a => ActivityOverlap.IsSignificant(a.StartedAtUtc, a.EndedAtUtc, ride.StartedAtUtc, ride.EndedAtUtc))
            .ToArray();
        if (overlaps.Length > 0 && confirmOverlap != true)
            return Results.Problem(statusCode: 409,
                title: "This ride overlaps a ride you already saved. Import it anyway only if it is a different ride.",
                extensions: new Dictionary<string, object?> { ["overlaps"] = overlaps });

        var profile = await db.RiderProfiles.AsNoTracking().Where(p => p.UserId == user)
            .Select(p => new { p.Values.FtpWatts, p.Values.WeightKg, p.Values.TimeZone }).SingleOrDefaultAsync(ct);
        var history = await db.MeasurementChanges.AsNoTracking().Where(m => m.UserId == user)
            .Select(m => new { m.EffectiveAtUtc, m.FtpWatts, m.PreviousFtpWatts, m.WeightKg }).ToListAsync(ct);
        var ftp = EffectiveMeasurement.FtpAt(history.Select(m => new FtpChange(m.EffectiveAtUtc, m.FtpWatts, m.PreviousFtpWatts)),
            ride.StartedAtUtc, profile?.FtpWatts);
        var weight = EffectiveMeasurement.WeightAt(history.Select(m => new WeightChange(m.EffectiveAtUtc, m.WeightKg)),
            ride.StartedAtUtc, profile?.WeightKg);

        var id = Guid.CreateVersion7();
        var record = ActivityFitImport.ToRecording(ride, user, id, hash, ftp, weight, profile?.TimeZone);
        try { ActivityRules.Validate(record, user, id); }
        catch (ArgumentException e) { return Results.Problem(statusCode: 400, title: $"The FIT file cannot be saved: {e.Message}"); }

        var entry = new ActivityEntry
        {
            Id = id, UserId = user, Name = record.Name, Notes = record.Notes, Rpe = record.Rpe,
            UploadHash = hash, RecordingJson = ActivityRules.Write(record), FitFile = bytes,
            StartedAtUtc = ride.StartedAtUtc, EndedAtUtc = ride.EndedAtUtc,
            LocalStartDate = await ActivityCalendarLink.StartDate(record.Snapshot, user, db, ct),
            CalendarMatchState = ActivityCalendarLink.Pending,
            SavedAtUtc = DateTimeOffset.UtcNow, ActiveSeconds = ride.ActiveSeconds,
            Status = record.Snapshot.Status, SensorData = ActivityRules.SensorData(record),
            Visibility = ProfileRules.PrivateVisibility, Origin = ActivityOrigins.FitImport,
        };
        ActivityFitnessMetrics.Apply(entry, record);
        entry.FtpAssessmentJson = await CalculateFtpAssessment(record, db, ct);
        db.Activities.Add(entry);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            // The same file arrived twice at once; the first import wins.
            db.Entry(entry).State = EntityState.Detached;
            return await ExistingImport(db, user, hash, ct) is { } winner
                ? Imported(winner, duplicate: true)
                : Results.Problem(statusCode: 409, title: "The ride could not be imported. Try again.");
        }
        db.Entry(entry).State = EntityState.Detached;
        await ActivityCalendarLink.Resolve(id, user, record.Snapshot, db, ct);
        return Imported(new ImportedActivity(entry.Id, entry.Revision, entry.Name, entry.StartedAtUtc,
            entry.EndedAtUtc, entry.ActiveSeconds, entry.TrainingStressScore), duplicate: false);
    }

    private static Task<ImportedActivity?> ExistingImport(AccountDbContext db, string user, string hash, CancellationToken ct) =>
        db.Activities.AsNoTracking()
            .Where(a => a.UserId == user && a.Origin == ActivityOrigins.FitImport && a.UploadHash == hash)
            .Select(a => new ImportedActivity(a.Id, a.Revision, a.Name, a.StartedAtUtc, a.EndedAtUtc,
                a.ActiveSeconds, a.TrainingStressScore)).SingleOrDefaultAsync(ct);

    private static IResult Imported(ImportedActivity entry, bool duplicate) => Results.Ok(new
    {
        entry.Id, entry.Revision, entry.Name, entry.StartedAtUtc, entry.EndedAtUtc, entry.ActiveSeconds,
        entry.TrainingStressScore, duplicate,
    });

    private static IResult TooLarge() =>
        Results.Problem(statusCode: 413, title: "FIT files can be at most 32 MiB.");
}
