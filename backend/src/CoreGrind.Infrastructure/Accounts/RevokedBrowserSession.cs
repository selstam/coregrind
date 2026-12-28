namespace CoreGrind.Infrastructure.Accounts;

public sealed record RevokedBrowserSession(string TicketDigest, DateTimeOffset ExpiresAtUtc);
