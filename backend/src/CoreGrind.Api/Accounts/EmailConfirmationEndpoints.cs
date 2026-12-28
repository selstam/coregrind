using System.ComponentModel.DataAnnotations;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Identity;

namespace CoreGrind.Api.Accounts;

internal static class EmailConfirmationEndpoints
{
    public static void Map(RouteGroupBuilder accounts)
    {
        accounts.MapPost("/confirm-email", Confirm).AllowAnonymous()
            .RequireRateLimiting("account-confirmation");
        accounts.MapPost("/resend-confirmation", Resend).AllowAnonymous()
            .RequireRateLimiting("password-recovery");
    }

    public static IResult Unavailable() =>
        Results.Problem(statusCode: 503,
            title: "Registration and invitations require email delivery. Contact the server owner.");

    private static async Task<IResult> Resend(ResendRequest request, AccountLinkMailer mailer, CancellationToken cancellation)
    {
        if (!await mailer.IsAvailableAsync(cancellation)) return Unavailable();
        var email = request.Email?.Trim();
        if (email is not { Length: > 0 and <= 254 } || email.Any(char.IsControl) ||
            !new EmailAddressAttribute().IsValid(email))
            return Results.Problem(statusCode: 400, title: "Enter a valid email address.");
        return mailer.TryQueueConfirmation(email)
            ? Results.Accepted()
            : Results.Problem(statusCode: 503, title: "Email confirmation is busy. Try again shortly.");
    }

    private static async Task<IResult> Confirm(ConfirmationRequest request, UserManager<AccountUser> users)
    {
        var token = AccountLinkProof.Decode(request.Account, request.Token);
        if (token is null) return InvalidLink();
        var user = await users.FindByIdAsync(request.Account!);
        if (user is null || !user.EmailConfirmationRequired) return InvalidLink();
        var result = await users.ConfirmEmailAsync(user, token);
        return result.Succeeded ? Results.NoContent() : InvalidLink();
    }

    private static IResult InvalidLink() =>
        Results.Problem(statusCode: 400,
            title: "This confirmation link is invalid or expired. Request a new link.");

    private sealed record ResendRequest(string? Email);
    private sealed record ConfirmationRequest(string? Account, string? Token);
}
