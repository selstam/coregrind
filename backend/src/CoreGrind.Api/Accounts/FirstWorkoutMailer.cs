using System.Globalization;
using System.Threading.Channels;
using CoreGrind.Core.Activities;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

internal sealed class FirstWorkoutMailer(
    IServiceScopeFactory scopes,
    PublicSiteOrigin site,
    SmtpEmailSender smtp,
    ILogger<FirstWorkoutMailer> logger) : BackgroundService
{
    private readonly Channel<Request> _queue = Channel.CreateBounded<Request>(
        new BoundedChannelOptions(64) { SingleReader = true });

    public void TryQueue(string userId, ActivityRecording recording)
    {
        if (site.Address is null || !Qualifies(recording)) return;
        if (!_queue.Writer.TryWrite(new Request(userId, recording.Id, DateTimeOffset.UtcNow)))
            logger.LogWarning("A first-workout email was not queued. Result: QueueFull.");
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await foreach (var request in _queue.Reader.ReadAllAsync(stoppingToken))
        {
            if (DateTimeOffset.UtcNow - request.QueuedAtUtc > TimeSpan.FromMinutes(2)) continue;
            try { await SendAsync(request, stoppingToken); }
            catch (Exception) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("A first-workout email could not be processed. Result: ProcessingFailed.");
            }
        }
    }

    private async Task SendAsync(Request request, CancellationToken cancellation)
    {
        if (site.Address is null || !await smtp.IsConfiguredAsync(cancellation)) return;
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var account = await db.Users.AsNoTracking().Where(user => user.Id == request.UserId)
            .Select(user => new { user.Email, user.EmailConfirmed }).SingleOrDefaultAsync(cancellation);
        if (account is not { EmailConfirmed: true, Email.Length: > 0 }) return;
        var recordingJson = await db.Activities.AsNoTracking()
            .Where(activity => activity.UserId == request.UserId && activity.Id == request.ActivityId)
            .Select(activity => activity.RecordingJson).SingleOrDefaultAsync(cancellation);
        if (recordingJson is null) return;
        var recording = ActivityRules.Read(recordingJson);
        if (!Qualifies(recording)) return;
        var profile = await db.RiderProfiles.AsNoTracking().Where(item => item.UserId == request.UserId)
            .Select(item => new { item.Values.FirstName, item.Values.Locale }).SingleOrDefaultAsync(cancellation);
        if (profile is null) return;
        var optedOut = await db.EmailPreferences.AsNoTracking().AnyAsync(preference =>
            preference.UserId == request.UserId &&
            preference.Category == EmailPreferenceCategories.TrainingMilestones &&
            !preference.Enabled, cancellation);
        if (optedOut) return;

        var inserted = await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO first_workout_email_claims (user_id, claimed_at_utc)
            VALUES ({request.UserId}, {DateTimeOffset.UtcNow})
            ON CONFLICT (user_id) DO NOTHING
            """, cancellation);
        if (inserted == 0) return;

        var load = ActivityTrainingLoad.Calculate(recording);
        var averagePower = ActivityMetrics.Statistics(recording.Telemetry?.Samples ?? [], sample => sample.PowerWatts).Average;
        var values = new Dictionary<string, string>
        {
            ["firstName"] = profile.FirstName,
            ["workoutName"] = recording.Name,
            ["duration"] = FormatDuration(recording.Snapshot.ActiveSeconds),
            ["averagePower"] = FormatWatts(averagePower),
            ["normalizedPower"] = FormatWatts(load.NormalizedPower),
            ["intensityFactor"] = Format(load.IntensityFactor, "0.00"),
            ["tss"] = Format(load.TrainingStressScore, "0"),
            ["activityUrl"] = new Uri(site.Address, $"rides/{recording.Id:D}").AbsoluteUri,
            ["performanceUrl"] = new Uri(site.Address, "performance").AbsoluteUri,
        };
        var result = await scope.ServiceProvider.GetRequiredService<ITemplatedEmailSender>().SendAsync(
            EmailTemplateKeys.FirstWorkout, profile.Locale ?? "en", account.Email, values, cancellation);
        if (result is EmailSendResult.TemplateNotFound or EmailSendResult.InvalidTemplate)
        {
            await db.FirstWorkoutEmailClaims.Where(claim => claim.UserId == request.UserId)
                .ExecuteDeleteAsync(cancellation);
            logger.LogWarning("A first-workout email was not accepted. Result: TemplateNotFound.");
        }
        else if (result != EmailSendResult.Accepted)
            logger.LogWarning("A first-workout email was not accepted. Result: {Result}.", result);
    }

    private static bool Qualifies(ActivityRecording recording) =>
        recording.Import is null && recording.Snapshot.Workout is not null && recording.Snapshot.ActiveSeconds > 0 &&
        recording.Telemetry?.Sources.Any(source => source.Kind == "virtual" && source.Metrics.Contains("powerWatts")) != true &&
        (recording.Snapshot.Status == "completed" || recording.Snapshot.RampEnd is not null);

    private static string Format(double? value, string format) =>
        value is { } number && double.IsFinite(number) ? number.ToString(format, CultureInfo.InvariantCulture) : "Not available";

    private static string FormatWatts(double? value) =>
        value is { } number && double.IsFinite(number) ? $"{number.ToString("0", CultureInfo.InvariantCulture)} W" : "Not available";

    private static string FormatDuration(double seconds)
    {
        var duration = TimeSpan.FromSeconds(Math.Max(0, seconds));
        var totalHours = (int)duration.TotalHours;
        return totalHours > 0
            ? $"{totalHours}:{duration.Minutes:00}:{duration.Seconds:00}"
            : $"{duration.Minutes}:{duration.Seconds:00}";
    }

    private sealed record Request(string UserId, Guid ActivityId, DateTimeOffset QueuedAtUtc);
}
