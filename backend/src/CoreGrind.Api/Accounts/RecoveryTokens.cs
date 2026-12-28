using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Options;

namespace CoreGrind.Api.Accounts;

internal sealed class RecoveryTokens(IDataProtectionProvider protection,
    ILogger<DataProtectorTokenProvider<AccountUser>> logger)
    : DataProtectorTokenProvider<AccountUser>(protection, new OptionsWrapper<DataProtectionTokenProviderOptions>(new()
    {
        Name = ProviderName,
        TokenLifespan = TimeSpan.FromHours(1),
    }), logger)
{
    public const string ProviderName = "CoreGrindPasswordRecovery";
}
