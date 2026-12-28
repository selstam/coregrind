using System.ComponentModel.DataAnnotations;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

public sealed class PasswordRecovery(UserManager<AccountUser> users, AccountDbContext database)
{
    // The operator may mint a reset token locally. HTTP callers must already possess one.
    public async Task<IdentityResult> ResetAsync(string? email, string? password, string? confirmation)
    {
        if (string.IsNullOrWhiteSpace(email) || email.Length > 254 || !new EmailAddressAttribute().IsValid(email.Trim()))
            return Failure("Enter a valid account email.");
        if (!AccountPasswords.IsValid(password)) return Failure("Passwords must be between 12 and 128 characters.");
        if (!AccountPasswords.Match(password, confirmation)) return Failure("Passwords must match.");
        var user = await users.FindByEmailAsync(email.Trim());
        if (user is null) return Failure("Account not found. No changes were made.");
        var token = await users.GeneratePasswordResetTokenAsync(user);
        var result = await ResetWithTokenAsync(user, token, password!, CancellationToken.None);
        return result.Succeeded ? result : Failure("Could not reset the password. No changes were made.");
    }

    internal async Task<IdentityResult> ResetWithTokenAsync(
        AccountUser user, string token, string password, CancellationToken cancellation)
    {
        await using var transaction = await database.Database.BeginTransactionAsync(cancellation);
        var result = await users.ResetPasswordAsync(user, token, password);
        if (!result.Succeeded) return result;
        user.AccessFailedCount = 0;
        user.LockoutEnd = null;
        await database.AccountSignInFailures.Where(failure => failure.UserId == user.Id).ExecuteDeleteAsync(cancellation);
        result = await users.UpdateAsync(user);
        if (!result.Succeeded) return result;
        await transaction.CommitAsync(cancellation);
        return IdentityResult.Success;
    }

    private static IdentityResult Failure(string message) => IdentityResult.Failed(new IdentityError
    {
        Code = "RecoveryFailed", Description = message,
    });
}
