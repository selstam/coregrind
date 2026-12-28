using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Identity;

namespace CoreGrind.Api.Accounts;

internal static class PasswordResetEndpoints
{
    public static void Map(RouteGroupBuilder accounts)
    {
        accounts.MapPost("/forgot-password", RequestReset).AllowAnonymous()
            .RequireRateLimiting("password-recovery");
        accounts.MapPost("/reset-password", Reset).AllowAnonymous()
            .RequireRateLimiting("account-credentials");
    }

    private static async Task<IResult> RequestReset(ForgotPasswordRequest request, AccountLinkMailer mailer,
        CancellationToken cancellation)
    {
        if (!await mailer.IsAvailableAsync(cancellation))
            return Results.Problem(statusCode: 503,
                title: "Email recovery is unavailable. Contact the server owner for help resetting your password.");
        var email = request.Email?.Trim();
        if (email is not { Length: > 0 and <= 254 } || email.Any(char.IsControl) ||
            !new EmailAddressAttribute().IsValid(email))
            return Results.Problem(statusCode: 400, title: "Enter a valid email address.");
        return mailer.TryQueueReset(email)
            ? Results.Accepted()
            : Results.Problem(statusCode: 503, title: "Email recovery is busy. Try again shortly.");
    }

    private static async Task<IResult> Reset(ResetPasswordRequest request, HttpContext context,
        UserManager<AccountUser> users, SignInManager<AccountUser> signIn, PasswordRecovery recovery,
        CancellationToken cancellation)
    {
        if (!AccountPasswords.IsValid(request.NewPassword))
            return Results.Problem(statusCode: 400, title: "Passwords must be between 12 and 128 characters.");
        if (!AccountPasswords.Match(request.NewPassword, request.ConfirmPassword))
            return Results.Problem(statusCode: 400, title: "Passwords must match.");
        var token = AccountLinkProof.Decode(request.Account, request.Token);
        if (token is null) return InvalidLink();
        var user = await users.FindByIdAsync(request.Account!);
        if (user is null) return InvalidLink();
        var result = await recovery.ResetWithTokenAsync(user, token, request.NewPassword!, cancellation);
        if (!result.Succeeded) return InvalidLink();
        if (context.User.FindFirstValue(ClaimTypes.NameIdentifier) == user.Id)
            await signIn.SignOutAsync();
        return Results.NoContent();
    }

    private static IResult InvalidLink() =>
        Results.Problem(statusCode: 400, title: "This reset link is invalid or expired. Request a new link.");

    private sealed record ForgotPasswordRequest(string? Email);
    private sealed record ResetPasswordRequest(string? Account, string? Token, string? NewPassword,
        string? ConfirmPassword);
}
