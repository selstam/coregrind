using System.Text;
using Microsoft.AspNetCore.WebUtilities;

namespace CoreGrind.Api.Accounts;

internal static class AccountLinkProof
{
    public static string? Decode(string? account, string? token)
    {
        if (account is not { Length: > 0 and <= 256 } || account.Any(char.IsControl) ||
            token is not { Length: > 0 and <= 2048 } ||
            !token.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_'))
            return null;
        try { return Encoding.UTF8.GetString(WebEncoders.Base64UrlDecode(token)); }
        catch (FormatException) { return null; }
    }
}
