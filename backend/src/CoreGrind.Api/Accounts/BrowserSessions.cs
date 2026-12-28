using System.Security.Claims;
using System.Security.Cryptography;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

internal sealed class BrowserSessions(AccountDbContext db, SignInManager<AccountUser> signIn)
{
    private const string TicketDigestClaim = "coregrind:ticket-digest";

    // The digest belongs to this request's principal. Identity never writes it to a cookie.
    internal static void Identify(ClaimsPrincipal principal, string cookie)
    {
        var digest = Convert.ToHexString(SHA256.HashData(WebEncoders.Base64UrlDecode(cookie)));
        principal.AddIdentity(new ClaimsIdentity([new Claim(TicketDigestClaim, digest)]));
    }

    internal async Task<bool> IsValidAsync(ClaimsPrincipal? principal, CancellationToken cancellation) =>
        principal?.FindFirstValue(TicketDigestClaim) is { } digest &&
        await signIn.ValidateSecurityStampAsync(principal) is not null &&
        !await db.RevokedBrowserSessions.AnyAsync(session => session.TicketDigest == digest, cancellation);

    internal async Task<IResult> SignOutAsync(HttpContext context)
    {
        var authentication = await context.AuthenticateAsync(IdentityConstants.ApplicationScheme);
        if (context.User.FindFirstValue(TicketDigestClaim) is not { } digest ||
            authentication.Properties?.ExpiresUtc is not { } expiresAtUtc)
            return Results.Unauthorized();

        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO revoked_browser_sessions (ticket_digest, expires_at_utc)
            VALUES ({digest}, {expiresAtUtc})
            ON CONFLICT (ticket_digest) DO NOTHING
            """, context.RequestAborted);
        await signIn.SignOutAsync();
        return Results.NoContent();
    }
}
