using System.Text.Json;
using CoreGrind.Api.Plans;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Fitness;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Fitness;


/// <summary>Training load and power profile from the rider's saved rides (ADR 0042).</summary>
internal static class FitnessEndpoints
{
    public const string Path = "/api/v1/fitness";
    private const int MaximumRangeDays = 3 * 366;
    private const int MaximumHistoryDays = 10 * 366;
    private static readonly JsonSerializerOptions FtpJson = new(JsonSerializerDefaults.Web);

    public static void AddFitness(this WebApplicationBuilder builder)
    {
        if (!string.IsNullOrWhiteSpace(builder.Configuration.GetConnectionString("Postgres")))
            builder.Services.AddHostedService<ActivityFitnessWorker>();
    }

    public static void MapFitnessEndpoints(this WebApplication app)
    {
        var group = app.MapGroup(Path).RequireAuthorization().WithTags("Fitness");
        group.MapGet("/load", Load);
        group.MapGet("/power-curve", Curve);
    }

    private static async Task<IResult> Load(DateOnly? from, DateOnly? through, HttpContext context, AccountDbContext db,
        TimeProvider time, CancellationToken ct)
    {
        var owner = CalendarSecurity.Owner(context);
        var end = through ?? await TrainingPlanLifecycle.RiderToday(db, owner, time, ct);
        var start = from ?? end.AddDays(-89);
        if (start > end || end.DayNumber - start.DayNumber > MaximumRangeDays)
            return CalendarSecurity.Invalid("Choose a date range of at most three years.");

        await ActivityFitness.EnsureMetrics(db, owner, ct);
        var rides = await db.Activities.AsNoTracking()
            .Where(a => a.UserId == owner && a.TrainingStressScore != null)
            .Select(a => new { a.LocalStartDate, a.StartedAtUtc, a.TrainingStressScore })
            .ToListAsync(ct);
        var stress = rides
            .GroupBy(ride => ride.LocalStartDate ?? DateOnly.FromDateTime(ride.StartedAtUtc.UtcDateTime))
            .ToDictionary(day => day.Key, day => day.Sum(ride => ride.TrainingStressScore ?? 0));
        // Fitness builds up over weeks, so the model starts at the first ride, not at the requested range.
        var modelStart = stress.Count == 0 ? start : DateOnly.FromDayNumber(Math.Min(stress.Keys.Min().DayNumber, start.DayNumber));
        if (end.DayNumber - modelStart.DayNumber > MaximumHistoryDays) modelStart = end.AddDays(-MaximumHistoryDays);
        var days = TrainingLoadModel.Daily(stress, modelStart, end).Where(day => day.Date >= start).ToArray();
        return Results.Ok(new { from = start, through = end, days });
    }

    private static async Task<IResult> Curve(int? days, HttpContext context, AccountDbContext db, TimeProvider time,
        CancellationToken ct)
    {
        var window = days ?? 90;
        if (window is < 1 or > MaximumHistoryDays) return CalendarSecurity.Invalid("Choose between 1 and 3,660 days.");
        var owner = CalendarSecurity.Owner(context);
        var today = await TrainingPlanLifecycle.RiderToday(db, owner, time, ct);
        var from = today.AddDays(1 - window);
        // Rides without a local start date fall back to their UTC date; a day's margin keeps them in the query.
        var earliest = new DateTimeOffset(from.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero).AddDays(-1);

        await ActivityFitness.EnsureMetrics(db, owner, ct);
        var rides = await db.Activities.AsNoTracking()
            .Where(a => a.UserId == owner && a.PowerCurveJson != null && a.StartedAtUtc >= earliest)
            .Select(a => new { a.Id, a.LocalStartDate, a.StartedAtUtc, a.PowerCurveJson, a.FtpAssessmentJson })
            .ToListAsync(ct);
        var profile = PowerProfile.Build(rides
            .Select(ride => new
            {
                ride, date = ride.LocalStartDate ?? DateOnly.FromDateTime(ride.StartedAtUtc.UtcDateTime),
            })
            .Where(item => item.date >= from && item.date <= today)
            .Select(item => new ProfileRide(item.ride.Id, item.date, item.ride.StartedAtUtc,
                ActivityFitnessMetrics.ReadCurve(item.ride.PowerCurveJson), ReadAssessment(item.ride.FtpAssessmentJson))));
        var points = profile.Points;
        var criticalPower = CriticalPower.Fit(points.Select(point => ((double)point.DurationSeconds, point.AverageWatts)));
        var test = profile.Test is { } tested ? new { activityId = tested.ActivityId, date = tested.Date } : null;

        // The FTP in the profile, with the change that set it when the history has one.
        var values = await db.RiderProfiles.AsNoTracking().Where(p => p.UserId == owner)
            .Select(p => new { p.Values.FtpWatts, p.Values.FtpStatus, p.Values.WeightKg })
            .SingleOrDefaultAsync(ct);
        var change = await db.MeasurementChanges.AsNoTracking()
            .Where(c => c.UserId == owner && c.FtpWatts != null)
            .OrderByDescending(c => c.EffectiveAtUtc)
            .Select(c => new { c.FtpWatts, c.FtpMethod, c.FtpActivityId, c.EffectiveAtUtc })
            .FirstOrDefaultAsync(ct);
        var current = values?.FtpWatts is double ftpWatts ? ftpWatts : (double?)null;
        var source = change is not null && current is double watts && change.FtpWatts == watts ? change : null;
        var ftp = current is double value
            ? new
            {
                watts = value, status = values!.FtpStatus, method = source?.FtpMethod,
                activityId = source?.FtpActivityId, changedAt = source?.EffectiveAtUtc,
            }
            : null;

        // Never applied automatically; the ride it comes from offers the update (ADR 0043).
        var twenty = points.FirstOrDefault(point => point.DurationSeconds == 1200);
        var estimatedFtp = twenty is null ? null : new
        {
            watts = (int)Math.Round(twenty.AverageWatts * FitnessParameters.TwentyMinuteFtpFactor, MidpointRounding.AwayFromZero),
            activityId = twenty.ActivityId, date = twenty.Date, source = twenty.Source,
        };
        var references = new List<(string Kind, double Watts, string? Source)>();
        if (criticalPower is not null) references.Add(("cp", criticalPower.CriticalPowerWatts, null));
        if (current is double profileFtp) references.Add(("ftp", profileFtp, "profile"));
        else if (estimatedFtp is not null) references.Add(("ftp", estimatedFtp.watts, "estimated"));
        var riderType = RiderTypes.Determine(points, current, values?.WeightKg, references);
        return Results.Ok(new { from, through = today, points, criticalPower, test, ftp, estimatedFtp, riderType });
    }

    private static FtpAssessment? ReadAssessment(string? json)
    {
        if (json is null) return null;
        try { return JsonSerializer.Deserialize<FtpAssessment>(json, FtpJson); }
        catch (JsonException) { return null; }
    }
}

internal static class ActivityFitness
{
    private const int BatchSize = 20;

    /// <summary>Calculates the rider's rides that are missing current metrics, before a fitness view reads them.</summary>
    public static Task<int> EnsureMetrics(AccountDbContext db, string owner, CancellationToken ct) =>
        Recalculate(db, owner, ct);

    /// <summary>Calculates every rider's rides that are missing current metrics. Runs once after startup.</summary>
    public static Task<int> RecalculateAll(AccountDbContext db, CancellationToken ct) => Recalculate(db, null, ct);

    /// <summary>
    /// Calculates stored metrics for rides saved before they existed or before the current calculation
    /// version. Each ride is read once; a ride that cannot be read is stored without values.
    /// </summary>
    private static async Task<int> Recalculate(AccountDbContext db, string? owner, CancellationToken ct)
    {
        var updated = 0;
        while (true)
        {
            var batch = await db.Activities.AsNoTracking()
                .Where(a => (owner == null || a.UserId == owner) && a.MetricsVersion < ActivityFitnessMetrics.CurrentVersion)
                .OrderBy(a => a.UserId).ThenBy(a => a.Id)
                .Select(a => new { a.UserId, a.Id, a.RecordingJson })
                .Take(BatchSize)
                .ToListAsync(ct);
            if (batch.Count == 0) return updated;
            foreach (var ride in batch)
            {
                double? tss = null;
                var curve = ActivityFitnessMetrics.WriteCurve([]);
                try { (tss, curve) = ActivityFitnessMetrics.Calculate(ActivityRules.Read(ride.RecordingJson)); }
                catch (Exception exception) when (exception is not OperationCanceledException) { }
                updated += await db.Activities
                    .Where(a => a.UserId == ride.UserId && a.Id == ride.Id && a.MetricsVersion < ActivityFitnessMetrics.CurrentVersion)
                    .ExecuteUpdateAsync(setters => setters
                        .SetProperty(a => a.TrainingStressScore, tss)
                        .SetProperty(a => a.PowerCurveJson, curve)
                        .SetProperty(a => a.MetricsVersion, ActivityFitnessMetrics.CurrentVersion), ct);
            }
        }
    }
}
