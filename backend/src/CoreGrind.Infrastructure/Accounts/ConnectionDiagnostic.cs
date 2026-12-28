namespace CoreGrind.Infrastructure.Accounts;

public sealed record ConnectionDiagnostic(
    Guid Id,
    string Kind,
    DateTimeOffset OccurredAtUtc,
    DateTimeOffset ReceivedAtUtc,
    string? Profile,
    string? Model,
    int? Opcode,
    int? ResultCode,
    string? ErrorType,
    string? UserId,
    Guid? SessionId,
    string? BrowserFamily,
    int? BrowserMajorVersion,
    string? OperatingSystem,
    string? FrontendBuildId = null,
    string? BackendBuildId = null);
