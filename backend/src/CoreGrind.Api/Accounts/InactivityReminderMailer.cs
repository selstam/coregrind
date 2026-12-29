using System.Globalization;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

/// <summary>Reminds riders every 30 days while they neither visit nor save a ride, up to three times in a row.</summary>
internal sealed class InactivityReminderMailer(
    IServiceScopeFactory scopes,
    PublicSiteOrigin site,
    SmtpEmailSender smtp,
    TimeProvider time,
    ILogger<InactivityReminderMailer> logger) : BackgroundService
{
    internal static readonly TimeSpan Interval = TimeSpan.FromDays(30);
    internal const int MaximumInARow = 3;
    private const string WorkoutNamePrefix = "CoreGrind - ";

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1), time);
        do
        {
            try { await SendDueAsync(stoppingToken); }
            catch (Exception) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("Inactivity reminders could not be processed. They will be retried.");
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    internal async Task SendDueAsync(CancellationToken cancellation)
    {
        if (site.Address is null || !await smtp.IsConfiguredAsync(cancellation)) return;
        List<string> due;
        await using (var scope = scopes.CreateAsyncScope())
            due = await Due(scope.ServiceProvider.GetRequiredService<AccountDbContext>(), time.GetUtcNow() - Interval)
                .OrderBy(user => user.RegisteredAtUtc).ThenBy(user => user.Id)
                .Select(user => user.Id).ToListAsync(cancellation);
        foreach (var userId in due)
            if (!await SendAsync(userId, cancellation)) return;
    }

    private static IQueryable<AccountUser> Due(AccountDbContext db, DateTimeOffset cutoff) =>
        db.Users.AsNoTracking().Where(user =>
            user.EmailConfirmed && user.Email != null && user.Email != "" &&
            (user.RegisteredAtUtc == null || user.RegisteredAtUtc <= cutoff) &&
            !db.AccountActivity.Any(active => active.UserId == user.Id && active.LastActiveAtUtc > cutoff) &&
            !db.Activities.Any(activity => activity.UserId == user.Id && activity.SavedAtUtc > cutoff) &&
            // Riders who have never ridden get the first-workout reminder first, then a full interval of quiet.
            !db.FirstWorkoutReminderClaims.Any(claim => claim.UserId == user.Id && claim.ClaimedAtUtc > cutoff) &&
            (db.Activities.Any(activity => activity.UserId == user.Id) ||
             db.FirstWorkoutEmailClaims.Any(claim => claim.UserId == user.Id) ||
             db.FirstWorkoutReminderClaims.Any(claim => claim.UserId == user.Id)) &&
            !db.InactivityReminders.Any(reminder => reminder.UserId == user.Id &&
                (reminder.LastSentAtUtc > cutoff ||
                 (reminder.SentCount >= MaximumInARow &&
                  !db.AccountActivity.Any(active => active.UserId == user.Id &&
                      active.LastActiveAtUtc > reminder.LastSentAtUtc) &&
                  !db.Activities.Any(activity => activity.UserId == user.Id &&
                      activity.SavedAtUtc > reminder.LastSentAtUtc)))) &&
            !db.EmailPreferences.Any(preference => preference.UserId == user.Id &&
                preference.Category == EmailPreferenceCategories.TrainingReminders && !preference.Enabled));

    /// <returns>False when the remaining reminders should wait for the next run.</returns>
    private async Task<bool> SendAsync(string userId, CancellationToken cancellation)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var now = time.GetUtcNow();
        var cutoff = now - Interval;
        // Earlier sends in this run can take a while, so check again that the reminder still applies.
        var email = await Due(db, cutoff).Where(user => user.Id == userId)
            .Select(user => user.Email).SingleOrDefaultAsync(cancellation);
        if (email is null) return true;
        var profile = await db.RiderProfiles.AsNoTracking().Where(item => item.UserId == userId)
            .Select(item => new { item.Values.FirstName, item.Values.Locale }).SingleOrDefaultAsync(cancellation);
        var lastRide = await LastRideLineAsync(db, userId, cancellation);

        var previous = await db.InactivityReminders.AsNoTracking()
            .SingleOrDefaultAsync(reminder => reminder.UserId == userId, cancellation);
        var returned = previous is not null && (
            await db.AccountActivity.AnyAsync(active => active.UserId == userId &&
                active.LastActiveAtUtc > previous.LastSentAtUtc, cancellation) ||
            await db.Activities.AnyAsync(activity => activity.UserId == userId &&
                activity.SavedAtUtc > previous.LastSentAtUtc, cancellation));
        var count = previous is null || returned ? 1 : previous.SentCount + 1;
        // The condition lets only one of several concurrent workers claim this interval.
        var claimed = await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO inactivity_reminders (user_id, last_sent_at_utc, sent_count)
            VALUES ({userId}, {now}, {count})
            ON CONFLICT (user_id) DO UPDATE SET
                last_sent_at_utc = EXCLUDED.last_sent_at_utc, sent_count = EXCLUDED.sent_count
            WHERE inactivity_reminders.last_sent_at_utc <= {cutoff}
            """, cancellation);
        if (claimed == 0) return true;

        var values = new Dictionary<string, string>
        {
            // Riders who have not finished onboarding have no name yet.
            ["firstName"] = string.IsNullOrWhiteSpace(profile?.FirstName) ? "there" : profile.FirstName,
            ["lastRideLine"] = lastRide,
            ["libraryUrl"] = new Uri(site.Address!, "library").AbsoluteUri,
            ["calendarUrl"] = new Uri(site.Address!, "calendar").AbsoluteUri,
            ["emailSettingsUrl"] = new Uri(site.Address!, "settings/email").AbsoluteUri,
        };
        var result = await scope.ServiceProvider.GetRequiredService<ITemplatedEmailSender>().SendAsync(
            EmailTemplateKeys.InactivityReminder, profile?.Locale ?? "en", email, values, cancellation);
        if (result == EmailSendResult.Accepted) return true;

        logger.LogWarning("An inactivity reminder was not accepted. Result: {Result}.", result);
        if (result is EmailSendResult.TemplateNotFound or EmailSendResult.InvalidTemplate or EmailSendResult.NotConfigured)
        {
            // Nothing was sent, so put back the state from before this attempt.
            var claim = db.InactivityReminders.Where(reminder => reminder.UserId == userId);
            if (previous is null) await claim.ExecuteDeleteAsync(cancellation);
            else
                await claim.ExecuteUpdateAsync(set => set
                    .SetProperty(reminder => reminder.LastSentAtUtc, previous.LastSentAtUtc)
                    .SetProperty(reminder => reminder.SentCount, previous.SentCount), cancellation);
        }
        // A bad translation or address affects one rider. Other failures would use up every remaining claim.
        return result is EmailSendResult.InvalidTemplate or EmailSendResult.InvalidRecipient;
    }

    private static async Task<string> LastRideLineAsync(
        AccountDbContext db, string userId, CancellationToken cancellation)
    {
        var ride = await db.Activities.AsNoTracking().Where(activity => activity.UserId == userId)
            .OrderByDescending(activity => activity.StartedAtUtc)
            .Select(activity => new { activity.Name, activity.LocalStartDate, activity.StartedAtUtc })
            .FirstOrDefaultAsync(cancellation);
        if (ride is null)
            return await db.FirstWorkoutEmailClaims.AnyAsync(claim => claim.UserId == userId, cancellation)
                ? "Your next ride is ready whenever you are." // They have ridden, but deleted their rides.
                : "You haven’t saved a ride yet, so your next one will be your first.";
        var name = ride.Name.StartsWith(WorkoutNamePrefix, StringComparison.Ordinal) &&
            ride.Name.Length > WorkoutNamePrefix.Length ? ride.Name[WorkoutNamePrefix.Length..] : ride.Name;
        var date = ride.LocalStartDate ?? DateOnly.FromDateTime(ride.StartedAtUtc.UtcDateTime);
        return $"Your last ride was {name} on {date.ToString("d MMMM yyyy", CultureInfo.InvariantCulture)}.";
    }
}
