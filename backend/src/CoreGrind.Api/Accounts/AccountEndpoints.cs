using System.ComponentModel.DataAnnotations;
using CoreGrind.Api.InstanceReporting;
using CoreGrind.Api.Social;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace CoreGrind.Api.Accounts;

public static class AccountEndpoints
{
    public static void MapAccountEndpoints(this WebApplication app)
    {
        var accounts = app.MapGroup("/api/v1/account").WithTags("Account");
        accounts.AddEndpointFilter(async (context, next) =>
        {
            if (!HttpMethods.IsGet(context.HttpContext.Request.Method))
            {
                try
                {
                    await context.HttpContext.RequestServices.GetRequiredService<IAntiforgery>()
                        .ValidateRequestAsync(context.HttpContext);
                }
                catch (AntiforgeryValidationException)
                {
                    return Results.Problem(statusCode: 400, title: "Security check failed. Refresh and try again.");
                }
            }
            return await next(context);
        });
        accounts.MapGet("/csrf", (HttpContext context, IAntiforgery antiforgery) =>
            Results.Ok(new { token = antiforgery.GetAndStoreTokens(context).RequestToken }));
        accounts.MapGet("/options", async (Invitations invitations, AccountLinkMailer mailer, AccountDbContext db, SetupState setup,
            CancellationToken cancellation) =>
        {
            var open = await invitations.IsOpenAsync(cancellation);
            return Results.Ok(new
            {
                registrationAvailable = !await setup.IsRequiredAsync(cancellation) && await mailer.IsAvailableAsync(cancellation),
                invitationRequired = !open && (await setup.IsCompletedAsync(cancellation) || await db.Users.AnyAsync(cancellation)),
            });
        });
        Invitations.Map(accounts);
        InstanceSetup.Map(accounts);
        EmailAdministration.Map(accounts);
        UserAdministration.Map(accounts);
        accounts.MapPost("/instance", InstanceSettings.Update)
            .RequireAuthorization(policy => policy.RequireRole(Invitations.AdminRole));
        HubMetricsEndpoints.Map(accounts);
        PasswordResetEndpoints.Map(accounts);
        EmailConfirmationEndpoints.Map(accounts);
        accounts.MapProfileEndpoints();
        accounts.MapEmailPreferenceEndpoints();
        accounts.MapAvatarEndpoints();
        accounts.MapFriendEndpoints();
        accounts.MapPost("/connection-diagnostics",
            (HttpContext context, ConnectionDiagnosticsRequest request, ConnectionDiagnostics diagnostics, CancellationToken cancellation) =>
                diagnostics.RecordAsync(context, request, cancellation))
            .RequireAuthorization().RequireRateLimiting("connection-diagnostics");
        accounts.MapGet("/session", async (HttpContext context, UserManager<AccountUser> users) =>
        {
            var user = await users.GetUserAsync(context.User);
            return user is null ? Results.Unauthorized() : Session(context, user);
        }).RequireAuthorization();
        accounts.MapPost("/register", Register).RequireRateLimiting("account-credentials");
        accounts.MapPost("/login", Login).RequireRateLimiting("account-credentials");
        accounts.MapPost("/last-active", (HttpContext context, AccountActivity activity) =>
            activity.RecordForegroundAsync(context)).RequireAuthorization().RequireRateLimiting("last-active");
        accounts.MapPost("/password", ChangePassword).RequireAuthorization().RequireRateLimiting("account-credentials");
        accounts.MapPost("/logout", (HttpContext context, BrowserSessions sessions) =>
            sessions.SignOutAsync(context)).RequireAuthorization();
        accounts.MapPost("/logout-everywhere", async (HttpContext context, UserManager<AccountUser> users,
            SignInManager<AccountUser> signIn) =>
        {
            var user = await users.GetUserAsync(context.User);
            if (user is not null)
            {
                var result = await users.UpdateSecurityStampAsync(user);
                if (!result.Succeeded) return Results.Problem(statusCode: 503, title: "Could not sign out everywhere. Try again.");
            }
            await signIn.SignOutAsync();
            return Results.NoContent();
        }).RequireAuthorization();
    }

    private static async Task<IResult> Register(RegistrationRequest request, Invitations invitations,
        UserManager<AccountUser> users, AccountLinkMailer mailer, HttpContext context,
        AccountDbContext db, RoleManager<IdentityRole> roles, SetupState setup)
    {
        var cancellation = context.RequestAborted;
        if (!await mailer.IsAvailableAsync(cancellation)) return EmailConfirmationEndpoints.Unavailable();
        if (await setup.IsRequiredAsync(cancellation))
            return Results.Problem(statusCode: 403, title: "Complete instance setup before registering.");
        var error = Validate(request.Email, request.Password);
        if (error is not null) return error;
        if (!AccountPasswords.Match(request.Password, request.ConfirmPassword))
            return Results.Problem(statusCode: 400, title: "Passwords must match.");
        var email = request.Email!.Trim();
        var user = new AccountUser
        {
            UserName = email, Email = email, EmailConfirmationRequired = true, RegisteredAtUtc = DateTimeOffset.UtcNow,
        };
        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await invitations.LockRegistrationAsync(cancellation);
        var registration = await setup.RegistrationAsync(cancellation);
        if (registration == PublicRegistration.SetupRequired)
            return Results.Problem(statusCode: 403, title: "Complete instance setup before registering.");
        var firstAccount = registration == PublicRegistration.FixtureFirstAccount;
        var code = request.InvitationCode;
        if ((code is not null || (!firstAccount && !await invitations.IsOpenAsync(cancellation))) &&
            !await invitations.IsUsableAsync(code, cancellation))
            return Invitations.InvalidCode();
        if (!await Invitations.EnsureRolesAsync(roles)) return RegistrationUnavailable();
        IdentityResult result;
        try { result = await users.CreateAsync(user, request.Password!); }
        catch (DbUpdateException exception) when (exception.InnerException is PostgresException { SqlState: "23505" })
        {
            return RegistrationFailed();
        }
        if (!result.Succeeded) return RegistrationFailed();
        var memberships = firstAccount ? new[] { Invitations.UserRole, Invitations.AdminRole }
            : new[] { Invitations.UserRole };
        if (!(await users.AddToRolesAsync(user, memberships)).Succeeded)
            return RegistrationUnavailable();
        if (code is not null && !await invitations.RedeemAsync(code, email, cancellation))
            return Invitations.InvalidCode();
        await transaction.CommitAsync(cancellation);
        mailer.TryQueueConfirmation(email);
        return Results.Accepted();
    }

    private static async Task<IResult> Login(Credentials request,
        UserManager<AccountUser> users, SignInManager<AccountUser> signIn, HttpContext context,
        AccountDbContext db, AccountActivity activity, SignInLockout lockout)
    {
        var error = Validate(request.Email, request.Password);
        if (error is not null) return error;
        var user = await users.FindByEmailAsync(request.Email!.Trim());
        if (user is null) return LoginFailed();
        // Failures lock the account for this client address only (S1-4), not account-wide.
        var client = SignInLockout.ClientKey(context.Connection.RemoteIpAddress);
        if (await lockout.IsLockedAsync(user.Id, client, context.RequestAborted)) return LoginFailed();
        var result = await signIn.CheckPasswordSignInAsync(user, request.Password!, lockoutOnFailure: false);
        if (!result.Succeeded)
        {
            // Count only a verified wrong password. NotAllowed (unconfirmed account) and LockedOut (account-wide
            // lock from failed password changes) are returned before the password is checked.
            if (!result.IsNotAllowed && !result.IsLockedOut && !result.RequiresTwoFactor)
                await lockout.RecordFailureAsync(user.Id, client);
            return LoginFailed();
        }
        await lockout.ClearAsync(user.Id, client, context.RequestAborted);
        await using var transaction = await db.Database.BeginTransactionAsync(context.RequestAborted);
        await activity.RecordSignInAsync(context, user.Id, "login");
        await transaction.CommitAsync(context.RequestAborted);
        await signIn.SignInAsync(user, new AuthenticationProperties
        {
            IsPersistent = request.RememberMe,
            ExpiresUtc = DateTimeOffset.UtcNow.Add(request.RememberMe ? TimeSpan.FromDays(30) : TimeSpan.FromHours(8)),
        });
        return Session(context, user);
    }

    private static async Task<IResult> ChangePassword(PasswordChangeRequest request, HttpContext context,
        UserManager<AccountUser> users, SignInManager<AccountUser> signIn)
    {
        if (!AccountPasswords.IsValid(request.CurrentPassword) || !AccountPasswords.IsValid(request.NewPassword))
            return Results.Problem(statusCode: 400, title: "Passwords must be between 12 and 128 characters.");
        if (!AccountPasswords.Match(request.NewPassword, request.ConfirmPassword))
            return Results.Problem(statusCode: 400, title: "Passwords must match.");
        if (request.CurrentPassword == request.NewPassword)
            return Results.Problem(statusCode: 400, title: "Choose a different new password.");
        var user = await users.GetUserAsync(context.User);
        if (user is null) return Results.Unauthorized();
        // Include lockout accounting when verifying the current password.
        var check = await signIn.CheckPasswordSignInAsync(user, request.CurrentPassword!, lockoutOnFailure: true);
        if (!check.Succeeded) return PasswordChangeFailed();
        // Identity persists the new hash and a new security stamp in the same update.
        var result = await users.ChangePasswordAsync(user, request.CurrentPassword!, request.NewPassword!);
        if (!result.Succeeded) return PasswordChangeFailed();
        await signIn.SignOutAsync();
        return Results.NoContent();
    }

    private static IResult PasswordChangeFailed() => Results.Problem(statusCode: 400,
        title: "Unable to change password. Check your current password or try again later.");

    private static IResult? Validate(string? email, string? password)
    {
        if (!ValidEmail(email) || !AccountPasswords.IsValid(password))
            return Results.Problem(statusCode: 400,
                title: "Enter a valid email and a password between 12 and 128 characters.");
        return null;
    }

    internal static bool ValidEmail(string? email) => email is { Length: > 0 and <= 254 } &&
        !email.Any(char.IsControl) && new EmailAddressAttribute().IsValid(email.Trim());

    private static IResult RegistrationFailed() => Results.Problem(statusCode: 400,
        title: "Unable to create an account. Check your details or try signing in.");
    private static IResult RegistrationUnavailable() => Results.Problem(statusCode: 503,
        title: "Registration is temporarily unavailable. Try again.");
    private static IResult LoginFailed() => Results.Problem(statusCode: 401,
        title: "Unable to sign in. Check your details or try again later.");
    private static IResult Session(HttpContext context, AccountUser user) =>
        Results.Ok(new SessionResponse(user.Id, user.Email!, context.User.IsInRole(Invitations.AdminRole)));
}

public sealed record Credentials(string? Email, string? Password, bool RememberMe = false);
public sealed record RegistrationRequest(string? Email, string? Password, string? ConfirmPassword, string? InvitationCode = null);
public sealed record PasswordChangeRequest(string? CurrentPassword, string? NewPassword, string? ConfirmPassword);
public sealed record SessionResponse(string Id, string Email, bool IsAdmin);
