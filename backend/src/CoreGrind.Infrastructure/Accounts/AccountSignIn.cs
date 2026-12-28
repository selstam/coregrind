using System.Net;

namespace CoreGrind.Infrastructure.Accounts;

public sealed record AccountSignIn(Guid Id, string UserId, DateTimeOffset SignedInAtUtc,
    string Kind, IPAddress? ClientIp, string? BrowserFamily, int? BrowserMajorVersion, string? OperatingSystem);

public sealed record AccountLastActive(string UserId, DateTimeOffset LastActiveAtUtc, DateTimeOffset? LastSignedInAtUtc = null);
