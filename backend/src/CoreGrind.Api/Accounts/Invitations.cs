using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

internal sealed class Invitations(AccountDbContext db, AccountAvailability availability, TimeProvider clock)
{
    private readonly AccountDbContext _db = db;
    public const string UserRole = "User";
    public const string AdminRole = "Admin";

    public static void Map(RouteGroupBuilder accounts)
    {
        accounts.MapPost("/invitation-check", Check).RequireRateLimiting("account-credentials");
        var admin = accounts.MapGroup("/invitations")
            .RequireAuthorization(policy => policy.RequireRole(AdminRole));
        admin.MapGet("", List);
        admin.MapPost("", Generate);
        admin.MapPost("/email", SendEmail).RequireRateLimiting("invitation-email");
        admin.MapPost("/open-registration", SetOpenRegistration);
        admin.MapPost("/{id:guid}/revoke", Revoke);
    }

    // Registration and operator role grants take this lock before reading Identity.
    // Updating this setting takes the same row lock.
    public async Task LockRegistrationAsync(CancellationToken cancellation)
    {
        var rows = await _db.Database.SqlQuery<string>(
            $"SELECT key FROM system_settings WHERE key = {SystemSetting.OpenRegistrationKey} FOR UPDATE")
            .ToListAsync(cancellation);
        if (rows.Count != 1)
            throw new InvalidOperationException("The open registration setting is missing.");
    }

    private IQueryable<SystemSetting> OpenRegistrationSetting =>
        _db.SystemSettings.Where(s => s.Key == SystemSetting.OpenRegistrationKey);

    public async Task<bool> IsOpenAsync(CancellationToken cancellation)
    {
        var value = await OpenRegistrationSetting.Select(s => s.ValueJson).SingleAsync(cancellation);
        return value is null ? availability.RegistrationEnabled : JsonSerializer.Deserialize<bool>(value);
    }

    public static async Task<bool> EnsureRolesAsync(RoleManager<IdentityRole> roles)
    {
        foreach (var role in new[] { UserRole, AdminRole })
        {
            if (!await roles.RoleExistsAsync(role) && !(await roles.CreateAsync(new IdentityRole(role))).Succeeded)
                return false;
        }
        return true;
    }

    public static IResult InvalidCode() => Results.Problem(statusCode: 403,
        title: "Enter a valid invitation code. This code may be invalid, used, or revoked.");

    private IQueryable<InvitationTicket> UnusedTickets =>
        _db.InvitationTickets.Where(t => t.RedeemedAtUtc == null && t.RevokedAtUtc == null);

    private static string? Digest(string? code)
    {
        if (code is null || code.Length > 128) return null;
        var normalized = code.Trim();
        return normalized.Length == 64
            ? Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(normalized.ToUpperInvariant())))
            : null;
    }

    public async Task<bool> IsUsableAsync(string? code, CancellationToken cancellation) =>
        Digest(code) is { } digest && await UnusedTickets.AnyAsync(t => t.Digest == digest, cancellation);

    public async Task<bool> RedeemAsync(string code, string username, CancellationToken cancellation)
    {
        var digest = Digest(code);
        if (digest is null) return false;
        var now = clock.GetUtcNow();
        return await UnusedTickets.Where(t => t.Digest == digest).ExecuteUpdateAsync(setters => setters
            .SetProperty(t => t.RedeemedAtUtc, now)
            .SetProperty(t => t.RedeemedByUsername, username), cancellation) == 1;
    }

    private static async Task<IResult> Check(InvitationCode request, Invitations invitations,
        AccountLinkMailer mailer, CancellationToken cancellation)
    {
        if (!await mailer.IsAvailableAsync(cancellation)) return EmailConfirmationEndpoints.Unavailable();
        return await invitations.IsUsableAsync(request.Code, cancellation) ? Results.NoContent() : InvalidCode();
    }

    private static async Task<IResult> List(Invitations invitations, PublicSiteOrigin site, SmtpEmailSender smtp,
        CancellationToken cancellation)
    {
        var openRegistration = await invitations.IsOpenAsync(cancellation);
        var tickets = await invitations._db.InvitationTickets.OrderByDescending(t => t.CreatedAtUtc).ThenBy(t => t.Id)
            .Select(t => new InvitationSummary(t.Id,
                t.RedeemedAtUtc != null ? "Used" : t.RevokedAtUtc != null ? "Revoked" : "Unused",
                t.CreatedAtUtc, t.RedeemedByUsername, t.RedeemedAtUtc))
            .ToListAsync(cancellation);
        return Results.Ok(new { openRegistration, tickets, emailAvailable = site.Address is not null && await smtp.IsConfiguredAsync(cancellation) });
    }

    private static async Task<IResult> Generate(Invitations invitations, AccountLinkMailer mailer, TimeProvider clock,
        CancellationToken cancellation)
    {
        if (!await mailer.IsAvailableAsync(cancellation)) return EmailConfirmationEndpoints.Unavailable();
        var code = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        invitations._db.InvitationTickets.Add(new InvitationTicket
        {
            Id = Guid.NewGuid(), Digest = Digest(code)!, CreatedAtUtc = clock.GetUtcNow(),
        });
        await invitations._db.SaveChangesAsync(cancellation);
        return Results.Ok(new { code });
    }

    private static async Task<IResult> SendEmail(InvitationEmail request, Invitations invitations,
        PublicSiteOrigin site, SmtpEmailSender smtp, TemplatedEmailSender mail,
        ILogger<Invitations> logger, CancellationToken cancellation)
    {
        if (site.Address is not { } origin || !await smtp.IsConfiguredAsync(cancellation))
            return Results.Problem(statusCode: 503,
                title: "Invitation email requires SMTP and a public site URL.");
        var recipient = request.Recipient?.Trim();
        if (recipient is not { Length: > 0 and <= 254 } || recipient.Any(char.IsControl))
            return Results.Problem(statusCode: 400, title: "Enter a valid recipient email address.");
        if (!await invitations.IsUsableAsync(request.Code, cancellation))
            return Results.Problem(statusCode: 409, title: "This ticket has been used, revoked, or is invalid.");

        var fragment = QueryString.Create("invitation", request.Code!.Trim());
        var actionUrl = new Uri(origin, "/register").AbsoluteUri + "#" + fragment.Value![1..];
        var result = await mail.SendAsync(EmailTemplateKeys.AccountInvitation, "en", recipient,
            new Dictionary<string, string> { ["actionUrl"] = actionUrl }, cancellation);
        if (result is EmailSendResult.Failed or EmailSendResult.TimedOut or EmailSendResult.TemplateNotFound
            or EmailSendResult.InvalidTemplate)
            logger.LogWarning("Invitation email was not accepted. Result: {Result}.", result);

        return result switch
        {
            EmailSendResult.Accepted => Results.NoContent(),
            EmailSendResult.InvalidRecipient => Results.Problem(statusCode: 400,
                title: "Enter a valid recipient email address."),
            EmailSendResult.TemplateNotFound or EmailSendResult.InvalidTemplate => Results.Problem(statusCode: 503,
                title: "The invitation email template is missing or invalid."),
            EmailSendResult.NotConfigured => Results.Problem(statusCode: 503,
                title: "Invitation email requires SMTP and a public site URL."),
            EmailSendResult.TimedOut => Results.Problem(statusCode: 504,
                title: "The invitation email timed out. Check with the recipient before trying again."),
            _ => Results.Problem(statusCode: 502,
                title: "The SMTP server did not accept the invitation. You can try again or copy the link."),
        };
    }

    private static async Task<IResult> SetOpenRegistration(RegistrationSetting request, Invitations invitations,
        CancellationToken cancellation)
    {
        if (request.OpenRegistration is not { } open)
            return Results.Problem(statusCode: 400, title: "Choose whether to allow open registration.");
        var value = JsonSerializer.Serialize(open);
        var changed = await invitations.OpenRegistrationSetting.ExecuteUpdateAsync(
            setters => setters.SetProperty(s => s.ValueJson, value), cancellation);
        return changed == 1 ? Results.NoContent() :
            Results.Problem(statusCode: 503, title: "The open registration setting is unavailable.");
    }

    private static async Task<IResult> Revoke(Guid id, Invitations invitations, TimeProvider clock,
        CancellationToken cancellation)
    {
        var now = clock.GetUtcNow();
        var changed = await invitations.UnusedTickets.Where(t => t.Id == id).ExecuteUpdateAsync(
            setters => setters.SetProperty(t => t.RevokedAtUtc, now), cancellation);
        return changed == 1 ? Results.NoContent() :
            Results.Problem(statusCode: 409, title: "This ticket is no longer available to revoke.");
    }

    private sealed record InvitationCode(string? Code);
    private sealed record InvitationEmail(string? Code, string? Recipient);
    private sealed record RegistrationSetting(bool? OpenRegistration);
    private sealed record InvitationSummary(Guid Id, string Status, DateTimeOffset CreatedAtUtc,
        string? RedeemedByUsername, DateTimeOffset? RedeemedAtUtc);
}
