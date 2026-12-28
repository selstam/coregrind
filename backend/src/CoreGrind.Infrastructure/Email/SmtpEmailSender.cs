using System.Diagnostics.CodeAnalysis;
using System.Net.Sockets;
using MailKit;
using MailKit.Net.Smtp;
using MailKit.Security;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MimeKit;

namespace CoreGrind.Infrastructure.Email;

public enum EmailSendResult
{
    Accepted, NotConfigured, InvalidRecipient, TimedOut, Failed, TemplateNotFound, InvalidTemplate,
}

public sealed class SmtpEmailSender(IConfiguration configuration, IServiceScopeFactory? scopes = null)
{
    public bool IsConfigured => IsValid(EnvironmentSettings());

    public async Task<bool> IsConfiguredAsync(CancellationToken cancellation) =>
        IsValid(await ReadAsync(cancellation));

    private async Task<SmtpSettings?> ReadAsync(CancellationToken cancellation)
    {
        if (Value("HOST") is not null || scopes is null) return EnvironmentSettings();
        await using var scope = scopes.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<SmtpConfiguration>().ReadAsync(cancellation);
    }

    public Task<EmailSendResult> SendTestAsync(string recipient, CancellationToken cancellation) =>
        SendAsync(recipient, "CoreGrind test email",
            new TextPart("plain") { Text = "This is a test email from your CoreGrind server." }, cancellation);

    public Task<EmailSendResult> SendTestAsync(SmtpSettings? settings, string recipient, CancellationToken cancellation) =>
        SendAsync(settings, recipient, "CoreGrind test email",
            new TextPart("plain") { Text = "This is a test email from your CoreGrind server." }, cancellation);

    internal async Task<EmailSendResult> SendAsync(
        string recipient, string subject, MimeEntity body, CancellationToken cancellation)
        => await SendAsync(await ReadAsync(cancellation), recipient, subject, body, cancellation);

    private static async Task<EmailSendResult> SendAsync(SmtpSettings? input,
        string recipient, string subject, MimeEntity body, CancellationToken cancellation)
    {
        var settings = Validate(input);
        if (settings is null) return EmailSendResult.NotConfigured;
        if (!TryMailbox(recipient, out var mailbox)) return EmailSendResult.InvalidRecipient;

        using var message = new MimeMessage();
        message.From.Add(settings.Sender);
        message.To.Add(mailbox);
        message.Subject = subject;
        message.Body = body;

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
        timeout.CancelAfter(settings.TimeoutMilliseconds);
        using var smtp = new SmtpClient();
        try
        {
            await smtp.ConnectAsync(settings.Host, settings.Port, settings.Security, timeout.Token);
            if (settings.Authenticate)
                await smtp.AuthenticateAsync(settings.Username, settings.Password, timeout.Token);
            await smtp.SendAsync(FormatOptions.Default, new SmtpSendRequest(message), timeout.Token);
            return EmailSendResult.Accepted;
        }
        catch (OperationCanceledException) when (!cancellation.IsCancellationRequested)
        {
            return EmailSendResult.TimedOut;
        }
        catch (TimeoutException)
        {
            return EmailSendResult.TimedOut;
        }
        catch (Exception exception) when (exception is IOException or SocketException
            or SmtpCommandException or MailKit.Security.AuthenticationException
            or SslHandshakeException or ServiceNotAuthenticatedException
            or ServiceNotConnectedException or NotSupportedException)
        {
            return EmailSendResult.Failed;
        }
    }

    public static bool IsValid(SmtpSettings? settings) => Validate(settings) is not null;

    public SmtpSettings EnvironmentSettings()
    {
        var securityName = Value("SECURESOCKETOPTIONS", "StartTls");
        var port = Value("PORT", Security(securityName) == SecureSocketOptions.SslOnConnect ? "465" : "587");
        return new SmtpSettings(Value("HOST"), int.TryParse(port, out var portNumber) ? portNumber : 0,
            bool.TryParse(Value("AUTHENTICATE", "true"), out var authenticate) ? securityName : null,
            authenticate, Value("USERNAME"), Value("PASSWORD"), Value("MAILFROM"),
            int.TryParse(Value("TIMEOUTMILLISECONDS", "30000"), out var timeout) ? timeout : 0);
    }

    private static SecureSocketOptions? Security(string? value) => value?.ToUpperInvariant() switch
        {
            "STARTTLS" => SecureSocketOptions.StartTls,
            "SSLONCONNECT" => SecureSocketOptions.SslOnConnect,
            "NONE" => SecureSocketOptions.None,
            _ => (SecureSocketOptions?)null,
        };

    private static Settings? Validate(SmtpSettings? input)
    {
        if (input is null) return null;
        var host = input.Host?.Trim();
        var security = Security(input.Security);
        var username = input.Username ?? "";
        var password = input.Password ?? "";
        if (string.IsNullOrEmpty(host) || host.Length > 253 || Uri.CheckHostName(host) == UriHostNameType.Unknown ||
            security is null ||
            input.Port is < 1 or > 65535 ||
            input.TimeoutMilliseconds is < 1 or > 120000 ||
            input.MailFrom?.Length > 254 || username.Length > 1024 || password.Length > 4096 ||
            (input.Authenticate && (security == SecureSocketOptions.None || username.Length == 0 || password.Length == 0)) ||
            !TryMailbox(input.MailFrom, out var sender))
            return null;

        return new Settings(host, input.Port, security.Value, input.Authenticate, username, password, sender, input.TimeoutMilliseconds);
    }

    private string? Value(string name)
    {
        var value = configuration[$"COREGRIND_SMTP_{name}"];
        return string.IsNullOrWhiteSpace(value) ? null : value;
    }

    private string Value(string name, string fallback) => Value(name) ?? fallback;

    private static bool TryMailbox(string? value, [NotNullWhen(true)] out MailboxAddress? address)
    {
        var input = value?.Trim() ?? "";
        if (System.Net.Mail.MailAddress.TryCreate(input, out var parsed) &&
            parsed.Address == input && MailboxAddress.TryParse(input, out var mailbox))
        {
            address = mailbox;
            return true;
        }
        address = null;
        return false;
    }

    private sealed record Settings(string Host, int Port, SecureSocketOptions Security,
        bool Authenticate, string Username, string Password, MailboxAddress Sender, int TimeoutMilliseconds);
}
