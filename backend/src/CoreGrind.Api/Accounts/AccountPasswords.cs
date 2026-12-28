namespace CoreGrind.Api.Accounts;

public static class AccountPasswords
{
    public static bool IsValid(string? password) => password is { Length: >= 12 and <= 128 };
    public static bool Match(string? password, string? confirmation) =>
        IsValid(password) && string.Equals(password, confirmation, StringComparison.Ordinal);
}
