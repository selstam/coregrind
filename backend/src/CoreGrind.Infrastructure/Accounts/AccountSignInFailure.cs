namespace CoreGrind.Infrastructure.Accounts;

/// <summary>
/// Failed password sign-ins for one account from one client address. Rows are short-lived: the hourly
/// retention job deletes them once the failure window and any lock have passed.
/// </summary>
public sealed class AccountSignInFailure
{
    public required string UserId { get; set; }
    public required string ClientKey { get; set; }
    // Times of the recent failures that are still inside the counting window.
    public DateTimeOffset[] FailedAtUtc { get; set; } = [];
    public DateTimeOffset LastFailedAtUtc { get; set; }
    public DateTimeOffset? LockedUntilUtc { get; set; }
}
