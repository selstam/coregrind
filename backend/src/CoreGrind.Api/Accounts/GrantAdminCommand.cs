using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

internal static class GrantAdminCommand
{
    public static async Task<int> RunAsync(IServiceProvider services, string[] args)
    {
        if (args.Length != 2 || args[0] != "--grant-admin" || string.IsNullOrWhiteSpace(args[1]))
        {
            Console.Error.WriteLine("Use --grant-admin <existing-account-id>.");
            return 2;
        }
        if (!services.GetRequiredService<AccountAvailability>().Configured)
        {
            Console.Error.WriteLine("Configure ConnectionStrings:Postgres before granting Admin.");
            return 2;
        }

        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var invitations = scope.ServiceProvider.GetRequiredService<Invitations>();
        var roles = scope.ServiceProvider.GetRequiredService<RoleManager<IdentityRole>>();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>();
        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync();
            await invitations.LockRegistrationAsync(CancellationToken.None);
            var user = await users.FindByIdAsync(args[1]);
            if (user is null)
            {
                Console.Error.WriteLine("No account with that ID was found.");
                return 1;
            }
            if (await Invitations.EnsureRolesAsync(roles) &&
                (await users.IsInRoleAsync(user, Invitations.AdminRole) ||
                    (await users.AddToRoleAsync(user, Invitations.AdminRole)).Succeeded) &&
                await users.IsInRoleAsync(user, Invitations.AdminRole))
            {
                await transaction.CommitAsync();
                Console.WriteLine("Admin membership verified. Sign in again to refresh the session.");
                return 0;
            }
        }
        catch (Exception)
        {
            // Avoid printing connection details or account data.
        }
        Console.Error.WriteLine("Could not verify the Admin grant. Check database availability and migrations.");
        return 1;
    }
}
