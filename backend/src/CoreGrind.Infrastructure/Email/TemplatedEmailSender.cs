using System.Globalization;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;
using MimeKit;

namespace CoreGrind.Infrastructure.Email;

public static class EmailTemplateKeys
{
    public const string PasswordReset = "password-reset";
    public const string EmailVerification = "email-verification";
    public const string AccountInvitation = "account-invitation";
    public const string FriendRequest = "friend-request";
    public const string Welcome = "welcome";
    public const string FirstWorkout = "first-workout";
    public const string FirstWorkoutReminder = "first-workout-reminder";
    public const string InactivityReminder = "inactivity-reminder";
}

public interface ITemplatedEmailSender
{
    Task<EmailSendResult> SendAsync(string key, string? locale, string recipient,
        IReadOnlyDictionary<string, string> values, CancellationToken cancellation);
}

public sealed class TemplatedEmailSender(AccountDbContext database, SmtpEmailSender smtp, PublicSiteOrigin site)
    : ITemplatedEmailSender
{
    public async Task<EmailSendResult> SendAsync(string key, string? locale, string recipient,
        IReadOnlyDictionary<string, string> values, CancellationToken cancellation)
    {
        var locales = CandidateLocales(locale);
        var templates = await database.EmailTemplates.AsNoTracking()
            .Where(template => template.Key == key && locales.Contains(template.Locale))
            .ToDictionaryAsync(template => template.Locale, cancellation);
        var selected = locales.FirstOrDefault(templates.ContainsKey);
        if (selected is null) return EmailSendResult.TemplateNotFound;

        var rendered = EmailTemplateRenderer.Render(templates[selected], values, site.Address);
        if (rendered is null) return EmailSendResult.InvalidTemplate;

        var body = new BodyBuilder { TextBody = rendered.TextBody, HtmlBody = rendered.HtmlBody };
        return await smtp.SendAsync(recipient, rendered.Subject, body.ToMessageBody(), cancellation);
    }

    private static string[] CandidateLocales(string? locale)
    {
        var candidates = new List<string>();
        if (!string.IsNullOrWhiteSpace(locale) && locale.Length <= 35)
        {
            try
            {
                for (var culture = CultureInfo.GetCultureInfo(locale);
                     culture.Name.Length != 0; culture = culture.Parent)
                    candidates.Add(culture.Name.ToLowerInvariant());
            }
            catch (CultureNotFoundException)
            {
                // An unsupported locale uses the default English row.
            }
        }
        if (!candidates.Contains("en")) candidates.Add("en");
        return candidates.ToArray();
    }
}
