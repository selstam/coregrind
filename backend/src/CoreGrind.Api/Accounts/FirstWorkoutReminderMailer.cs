using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

/// <summary>Reminds riders once if they have no saved ride a week after registering.</summary>
internal sealed class FirstWorkoutReminderMailer(
    IServiceScopeFactory scopes,
    PublicSiteOrigin site,
    SmtpEmailSender smtp,
    TimeProvider time,
    ILogger<FirstWorkoutReminderMailer> logger) : BackgroundService
{
    internal static readonly TimeSpan Delay = TimeSpan.FromDays(7);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1), time);
        do
        {
            try { await SendDueAsync(stoppingToken); }
            catch (Exception) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("First-workout reminders could not be processed. They will be retried.");
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    internal async Task SendDueAsync(CancellationToken cancellation)
    {
        if (site.Address is null || !await smtp.IsConfiguredAsync(cancellation)) return;
        List<string> due;
        await using (var scope = scopes.CreateAsyncScope())
            due = await Due(scope.ServiceProvider.GetRequiredService<AccountDbContext>())
                .OrderBy(user => user.RegisteredAtUtc).ThenBy(user => user.Id)
                .Select(user => user.Id).ToListAsync(cancellation);
        foreach (var userId in due)
            if (!await SendAsync(userId, cancellation)) return;
    }

    // Accounts from before registration dates were stored, with nothing to estimate one from, count as due.
    private IQueryable<AccountUser> Due(AccountDbContext db)
    {
        var cutoff = time.GetUtcNow() - Delay;
        return db.Users.AsNoTracking().Where(user =>
            user.EmailConfirmed && user.Email != null && user.Email != "" &&
            (user.RegisteredAtUtc == null || user.RegisteredAtUtc <= cutoff) &&
            !db.Activities.Any(activity => activity.UserId == user.Id) &&
            // A rider who deleted their rides has still completed a first workout.
            !db.FirstWorkoutEmailClaims.Any(claim => claim.UserId == user.Id) &&
            !db.FirstWorkoutReminderClaims.Any(claim => claim.UserId == user.Id) &&
            !db.EmailPreferences.Any(preference => preference.UserId == user.Id &&
                preference.Category == EmailPreferenceCategories.TrainingReminders && !preference.Enabled));
    }

    /// <returns>False when the remaining reminders should wait for the next run.</returns>
    private async Task<bool> SendAsync(string userId, CancellationToken cancellation)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        // Earlier sends in this run can take a while, so check again that the reminder still applies.
        var email = await Due(db).Where(user => user.Id == userId)
            .Select(user => user.Email).SingleOrDefaultAsync(cancellation);
        if (email is null) return true;
        var profile = await db.RiderProfiles.AsNoTracking().Where(item => item.UserId == userId)
            .Select(item => new { item.Values.FirstName, item.Values.Locale }).SingleOrDefaultAsync(cancellation);

        var inserted = await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO first_workout_reminder_claims (user_id, claimed_at_utc)
            VALUES ({userId}, {time.GetUtcNow()})
            ON CONFLICT (user_id) DO NOTHING
            """, cancellation);
        if (inserted == 0) return true;

        var values = new Dictionary<string, string>
        {
            // Riders who have not finished onboarding have no name yet.
            ["firstName"] = string.IsNullOrWhiteSpace(profile?.FirstName) ? "there" : profile.FirstName,
            ["libraryUrl"] = new Uri(site.Address!, "library").AbsoluteUri,
            ["plansUrl"] = new Uri(site.Address!, "plans").AbsoluteUri,
            ["emailSettingsUrl"] = new Uri(site.Address!, "settings/email").AbsoluteUri,
        };
        var result = await scope.ServiceProvider.GetRequiredService<ITemplatedEmailSender>().SendAsync(
            EmailTemplateKeys.FirstWorkoutReminder, profile?.Locale ?? "en", email, values, cancellation);
        if (result == EmailSendResult.Accepted) return true;

        logger.LogWarning("A first-workout reminder was not accepted. Result: {Result}.", result);
        if (result is EmailSendResult.TemplateNotFound or EmailSendResult.InvalidTemplate or EmailSendResult.NotConfigured)
            await db.FirstWorkoutReminderClaims.Where(claim => claim.UserId == userId)
                .ExecuteDeleteAsync(cancellation);
        // A bad translation or address affects one rider. Other failures would use up every remaining claim.
        return result is EmailSendResult.InvalidTemplate or EmailSendResult.InvalidRecipient;
    }
}
