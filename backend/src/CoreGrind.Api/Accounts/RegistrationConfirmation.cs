using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Identity;

namespace CoreGrind.Api.Accounts;

internal sealed class RegistrationConfirmation : IUserConfirmation<AccountUser>
{
    public Task<bool> IsConfirmedAsync(UserManager<AccountUser> manager, AccountUser user) =>
        Task.FromResult(user.EmailConfirmed || !user.EmailConfirmationRequired);
}
