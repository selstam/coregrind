using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Threading.Channels;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Tests;

internal sealed class TestConfirmationMail(TemplatedEmailSender mail, AccountDbContext database) : ITemplatedEmailSender
{
    private static readonly ConcurrentDictionary<string, Channel<Uri>> Inboxes =
        new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, Channel<TemplatedMail>> FriendInboxes =
        new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, Channel<TemplatedMail>> WelcomeInboxes =
        new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, Channel<TemplatedMail>> FirstWorkoutInboxes =
        new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, Channel<TemplatedMail>> InactivityReminderInboxes =
        new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, EmailSendResult> InactivityReminderResults =
        new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, Channel<TemplatedMail>> FirstWorkoutReminderInboxes =
        new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, EmailSendResult> FirstWorkoutReminderResults =
        new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, EmailSendResult> FirstWorkoutResults =
        new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, Channel<EmailSendResult>> FirstWorkoutAttempts =
        new(StringComparer.OrdinalIgnoreCase);

    public async Task<EmailSendResult> SendAsync(string key, string? locale, string recipient,
        IReadOnlyDictionary<string, string> values, CancellationToken cancellation)
    {
        if (key == EmailTemplateKeys.EmailVerification)
        {
            Inbox(recipient).Writer.TryWrite(new Uri(values["actionUrl"]));
            return EmailSendResult.Accepted;
        }
        if (key == EmailTemplateKeys.FriendRequest)
        {
            FriendInbox(recipient).Writer.TryWrite(new TemplatedMail(key, locale, values));
            return EmailSendResult.Accepted;
        }
        if (key == EmailTemplateKeys.Welcome)
        {
            WelcomeInbox(recipient).Writer.TryWrite(new TemplatedMail(key, locale, values));
            return EmailSendResult.Accepted;
        }
        if (key == EmailTemplateKeys.InactivityReminder)
        {
            var result = InactivityReminderResults.GetValueOrDefault(recipient, EmailSendResult.Accepted);
            if (result == EmailSendResult.Accepted)
                InactivityReminderInbox(recipient).Writer.TryWrite(new TemplatedMail(key, locale, values));
            return result;
        }
        if (key == EmailTemplateKeys.FirstWorkoutReminder)
        {
            var result = FirstWorkoutReminderResults.GetValueOrDefault(recipient, EmailSendResult.Accepted);
            if (result == EmailSendResult.Accepted)
                FirstWorkoutReminderInbox(recipient).Writer.TryWrite(new TemplatedMail(key, locale, values));
            return result;
        }
        if (key == EmailTemplateKeys.FirstWorkout)
        {
            var result = FirstWorkoutResults.TryGetValue(recipient, out var configured)
                ? configured
                : await database.EmailTemplates.AnyAsync(template => template.Key == key, cancellation)
                    ? EmailSendResult.Accepted
                    : EmailSendResult.TemplateNotFound;
            FirstWorkoutAttemptInbox(recipient).Writer.TryWrite(result);
            if (result == EmailSendResult.Accepted)
                FirstWorkoutInbox(recipient).Writer.TryWrite(new TemplatedMail(key, locale, values));
            return result;
        }
        return await mail.SendAsync(key, locale, recipient, values, cancellation);
    }

    internal static async Task<TemplatedMail> ReceiveFriendRequestAsync(string recipient,
        CancellationToken cancellation) => await FriendInbox(recipient).Reader.ReadAsync(cancellation);

    internal static bool TryReceiveFriendRequest(string recipient, out TemplatedMail? message) =>
        FriendInbox(recipient).Reader.TryRead(out message);

    internal static async Task<TemplatedMail> ReceiveWelcomeAsync(string recipient,
        CancellationToken cancellation) => await WelcomeInbox(recipient).Reader.ReadAsync(cancellation);

    internal static bool TryReceiveWelcome(string recipient, out TemplatedMail? message) =>
        WelcomeInbox(recipient).Reader.TryRead(out message);

    internal static async Task<TemplatedMail> ReceiveFirstWorkoutAsync(string recipient,
        CancellationToken cancellation) => await FirstWorkoutInbox(recipient).Reader.ReadAsync(cancellation);

    internal static bool TryReceiveFirstWorkout(string recipient, out TemplatedMail? message) =>
        FirstWorkoutInbox(recipient).Reader.TryRead(out message);

    internal static async Task<EmailSendResult> ReceiveFirstWorkoutAttemptAsync(string recipient,
        CancellationToken cancellation) => await FirstWorkoutAttemptInbox(recipient).Reader.ReadAsync(cancellation);

    internal static void SetFirstWorkoutResult(string recipient, EmailSendResult result) =>
        FirstWorkoutResults[recipient] = result;

    internal static bool TryReceiveInactivityReminder(string recipient, out TemplatedMail? message) =>
        InactivityReminderInbox(recipient).Reader.TryRead(out message);

    internal static void SetInactivityReminderResult(string recipient, EmailSendResult result) =>
        InactivityReminderResults[recipient] = result;

    private static Channel<TemplatedMail> InactivityReminderInbox(string recipient) =>
        InactivityReminderInboxes.GetOrAdd(recipient, _ => Channel.CreateUnbounded<TemplatedMail>());

    internal static bool TryReceiveFirstWorkoutReminder(string recipient, out TemplatedMail? message) =>
        FirstWorkoutReminderInbox(recipient).Reader.TryRead(out message);

    internal static void SetFirstWorkoutReminderResult(string recipient, EmailSendResult result) =>
        FirstWorkoutReminderResults[recipient] = result;

    private static Channel<TemplatedMail> FirstWorkoutReminderInbox(string recipient) =>
        FirstWorkoutReminderInboxes.GetOrAdd(recipient, _ => Channel.CreateUnbounded<TemplatedMail>());

    internal static async Task<HttpResponseMessage> CompleteRegistrationAsync(
        HttpClient client, string path, object data, HttpResponseMessage response)
    {
        if (path != "register" || response.StatusCode != HttpStatusCode.Accepted) return response;
        response.Dispose();
        var credentials = JsonSerializer.SerializeToElement(data, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        var email = credentials.GetProperty("email").GetString()!;
        var password = credentials.GetProperty("password").GetString()!;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var link = await Inbox(email.Trim()).Reader.ReadAsync(timeout.Token);
        var proof = QueryHelpers.ParseQuery(link.Fragment[1..]);
        using var confirmed = await EmailTests.Post(client, "confirm-email",
            new { account = proof["account"].ToString(), token = proof["token"].ToString() });
        confirmed.EnsureSuccessStatusCode();
        return await EmailTests.Post(client, "login", new { email, password });
    }

    private static Channel<Uri> Inbox(string email) => Inboxes.GetOrAdd(email, _ => Channel.CreateUnbounded<Uri>());
    private static Channel<TemplatedMail> FriendInbox(string email) =>
        FriendInboxes.GetOrAdd(email, _ => Channel.CreateUnbounded<TemplatedMail>());
    private static Channel<TemplatedMail> WelcomeInbox(string email) =>
        WelcomeInboxes.GetOrAdd(email, _ => Channel.CreateUnbounded<TemplatedMail>());
    private static Channel<TemplatedMail> FirstWorkoutInbox(string email) =>
        FirstWorkoutInboxes.GetOrAdd(email, _ => Channel.CreateUnbounded<TemplatedMail>());
    private static Channel<EmailSendResult> FirstWorkoutAttemptInbox(string email) =>
        FirstWorkoutAttempts.GetOrAdd(email, _ => Channel.CreateUnbounded<EmailSendResult>());

    internal sealed record TemplatedMail(string Key, string? Locale, IReadOnlyDictionary<string, string> Values);
}
