using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.AspNetCore.Identity;

namespace CoreGrind.Api.Accounts;

internal static class EmailAdministration
{
    public static void Map(RouteGroupBuilder accounts)
    {
        var email = accounts.MapGroup("/email")
            .RequireAuthorization(policy => policy.RequireRole(Invitations.AdminRole));
        email.MapGet("", (SmtpConfiguration settings, SmtpEmailSender sender, CancellationToken cancellation) =>
            settings.StatusAsync(sender.IsConfigured, cancellation));
        email.MapPost("", Save).RequireRateLimiting("email-test");
        email.MapPost("/test", SendTest).RequireRateLimiting("email-test");
    }

    private static async Task<IResult> Save(SmtpSettings input, HttpContext context, UserManager<AccountUser> users,
        SmtpConfiguration settings, SmtpEmailSender sender, CancellationToken cancellation)
    {
        if (settings.EnvironmentManaged)
            return Results.Problem(statusCode: 409, title: "SMTP is managed by the server's environment settings.");
        var user = await users.GetUserAsync(context.User);
        if (user is null) return Results.Unauthorized();
        var candidate = await settings.WithSavedPasswordAsync(input, cancellation);
        if (ValidateSettings(candidate, settings, environmentManaged: false) is { } error) return error;
        var result = await sender.SendTestAsync(candidate, user.Email ?? "", cancellation);
        if (result != EmailSendResult.Accepted) return TestResult(result);
        await settings.SaveAsync(candidate, cancellation);
        return Results.NoContent();
    }

    internal static IResult? ValidateSettings(SmtpSettings? input, SmtpConfiguration settings, bool environmentManaged)
    {
        if (!environmentManaged && input?.Authenticate == true && !settings.EncryptionKeyConfigured)
            return Results.Problem(statusCode: 503,
                title: "Set a valid COREGRIND_ENCRYPTION_KEY in the backend environment before saving SMTP credentials.");
        return SmtpEmailSender.IsValid(input) ? null : Results.Problem(statusCode: 400,
            title: "Enter valid SMTP settings. Authentication requires TLS, a username, and a password.");
    }

    private static async Task<IResult> SendTest(HttpContext context, UserManager<AccountUser> users,
        SmtpEmailSender sender, ILogger<SmtpEmailSender> logger, CancellationToken cancellation)
    {
        var user = await users.GetUserAsync(context.User);
        if (user is null) return Results.Unauthorized();
        var result = await sender.SendTestAsync(user.Email ?? "", cancellation);
        if (result is EmailSendResult.Failed or EmailSendResult.TimedOut)
            logger.LogWarning("SMTP test ended with result {EmailResult}.", result);

        return TestResult(result);
    }

    internal static IResult TestResult(EmailSendResult result) => result switch
        {
            EmailSendResult.Accepted => Results.NoContent(),
            EmailSendResult.NotConfigured => Results.Problem(statusCode: 503,
                title: "SMTP settings are missing or invalid."),
            EmailSendResult.InvalidRecipient => Results.Problem(statusCode: 400,
                title: "Enter a valid recipient email address."),
            EmailSendResult.TimedOut => Results.Problem(statusCode: 504,
                title: "The SMTP test timed out. Check your inbox before trying again."),
            _ => Results.Problem(statusCode: 502,
                title: "The SMTP test failed. Check your SMTP settings and server connectivity."),
        };
}
