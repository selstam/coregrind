using System.Text.Json;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Profiles;
using CoreGrind.Core.Workouts;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Activities;

public static partial class ActivityEndpoints
{
    private static readonly JsonSerializerOptions FtpJson = new(JsonSerializerDefaults.Web);
    private sealed record FtpDecision(string Action, double CurrentFtpWatts);

    private static async Task<string?> CalculateFtpAssessment(ActivityRecording record, AccountDbContext db, CancellationToken ct)
    {
        WorkoutDocument? official = null;
        var snapshot = record.Snapshot;
        if (snapshot.Workout is { CoreGrindFtpTest: not null } workout && snapshot.WorkoutId is Guid id)
        {
            // The local official tests are trusted, and so are synchronized Hub workouts: the Hub is the reviewed
            // master source (ADR 0043). Personal copies of other people's workouts never are.
            var definition = await (
                from copy in db.LibraryEntries.AsNoTracking()
                join source in db.SharedWorkouts.AsNoTracking() on copy.CommunityRevisionId equals (Guid?)source.Id
                where copy.Id == id && copy.UserId == record.OwnerId && copy.Revision >= snapshot.WorkoutRevision &&
                    source.OriginalId == null
                select source.DefinitionJson).SingleOrDefaultAsync(ct);
            WorkoutDocument? template = null;
            try { template = string.IsNullOrEmpty(definition) ? null : WorkoutJson.Read(definition); }
            catch (JsonException) { }
            if (template is not null && OfficialFtpTest.Matches(template, workout))
                official = template;
        }
        var current = await db.RiderProfiles.AsNoTracking().Where(p => p.UserId == record.OwnerId)
            .Select(p => p.Values.FtpWatts).SingleOrDefaultAsync(ct);
        var assessment = FtpAssessmentRules.Evaluate(record, official, current);
        return assessment is null ? null : JsonSerializer.Serialize(assessment, FtpJson);
    }

    private static FtpAssessment? ReadFtp(string? json) =>
        json is null ? null : JsonSerializer.Deserialize<FtpAssessment>(json, FtpJson);

    private static IResult FtpResponse(FtpAssessment? assessment, double? current) => Results.Ok(new
    {
        assessment,
        currentFtpWatts = current,
        canUpdate = current is double watts && assessment is { ProposedWatts: int proposed, State: "offered" or "result" } &&
            FtpAssessmentRules.Qualifies(proposed, watts)
    });

    private static async Task<IResult> GetFtpAssessment(Guid id, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var owner = Owner(context);
        var owned = db.Activities.Where(a => a.Id == id && a.UserId == owner);
        var summary = await owned.AsNoTracking()
            .Select(a => new { a.FtpAssessmentJson }).SingleOrDefaultAsync(ct);
        if (summary is null) return Results.NotFound();
        var assessment = ReadFtp(summary.FtpAssessmentJson);
        if (assessment is { Method: "ftp-ramp", State: "invalid", Reason: "A completed ramp step was outside the target range." })
        {
            // Re-evaluate only saved results rejected by the former power tolerance.
            var recording = await owned.Select(a => a.RecordingJson).SingleOrDefaultAsync(ct);
            if (recording is null) return Results.NotFound();
            var updated = await CalculateFtpAssessment(ActivityRules.Read(recording), db, ct);
            if (ReadFtp(updated) is { Method: "ftp-ramp" } rescored)
            {
                var changed = await owned.Where(a => a.FtpAssessmentJson == summary.FtpAssessmentJson)
                    .ExecuteUpdateAsync(p => p.SetProperty(a => a.FtpAssessmentJson, updated), ct);
                assessment = changed > 0 ? rescored :
                    ReadFtp(await owned.Select(a => a.FtpAssessmentJson).SingleOrDefaultAsync(ct));
            }
        }
        var current = await db.RiderProfiles.AsNoTracking().Where(p => p.UserId == owner)
            .Select(p => p.Values.FtpWatts).SingleOrDefaultAsync(ct);
        return FtpResponse(assessment, current);
    }

    private static async Task<IResult> DecideFtpAssessment(Guid id, FtpDecision request, HttpContext context,
        AccountDbContext db, CancellationToken ct)
    {
        if (request.Action is not ("confirm" or "dismiss" or "accept")) return Results.BadRequest();
        var owner = Owner(context);
        var activity = await db.Activities.AsNoTracking().Where(a => a.Id == id && a.UserId == owner)
            .Select(a => new { a.Revision, a.FtpAssessmentJson }).SingleOrDefaultAsync(ct);
        if (activity is null) return Results.NotFound();
        var assessment = ReadFtp(activity.FtpAssessmentJson);
        var profile = await db.RiderProfiles.SingleOrDefaultAsync(p => p.UserId == owner && p.CompletedAtUtc != null, ct);
        if (assessment is not { ProposedWatts: int proposed } || profile?.Values.FtpWatts is not { } current)
            return Results.NotFound();
        if (assessment.State is "accepted" or "dismissed") return FtpResponse(assessment, current);
        if (request.Action == "confirm" && assessment.State is not ("confirm" or "offered"))
            return Results.BadRequest();

        if (request.Action == "accept")
        {
            if (assessment.State is not ("offered" or "result") || request.CurrentFtpWatts != current ||
                !FtpAssessmentRules.Qualifies(proposed, current))
                return Results.Problem(statusCode: 409, title: "Your saved FTP or this suggestion changed. Review the current comparison.");
            var now = DateTimeOffset.UtcNow;
            var status = assessment.Method is "ftp-ramp" or "ftp-20-minute" or "baseline" or "power-profile"
                ? "known" : profile.Values.FtpStatus;
            profile.Values = profile.Values with { FtpWatts = proposed, FtpStatus = status };
            profile.UpdatedAtUtc = now;
            profile.Revision++;
            db.MeasurementChanges.Add(new MeasurementChange
            {
                UserId = owner, EffectiveAtUtc = now, WeightKg = profile.Values.WeightKg, PreviousFtpWatts = current,
                FtpWatts = proposed, FtpStatus = status, FtpActivityId = id, FtpMethod = assessment.Method
            });
            current = proposed;
        }
        assessment = assessment with
        {
            State = request.Action switch { "confirm" => "offered", "dismiss" => "dismissed", _ => "accepted" }
        };
        var updatedAssessment = JsonSerializer.Serialize(assessment, FtpJson);
        var changedActivity = new ActivityEntry { Id = id, UserId = owner, Revision = activity.Revision + 1,
            FtpAssessmentJson = updatedAssessment };
        db.Attach(changedActivity);
        db.Entry(changedActivity).Property(entry => entry.FtpAssessmentJson).IsModified = true;
        var revisionProperty = db.Entry(changedActivity).Property(entry => entry.Revision);
        revisionProperty.OriginalValue = activity.Revision;
        revisionProperty.IsModified = true;
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException)
        {
            return Results.Problem(statusCode: 409, title: "Your saved FTP or this suggestion changed. Review the current comparison.");
        }
        return FtpResponse(assessment, current);
    }
}
