using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

internal sealed class ConnectionDiagnostics(
    ILogger<ConnectionDiagnostics> logger, TimeProvider time, AccountDbContext db)
{
    private static readonly JsonSerializerOptions DatabaseJson = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };

    public async Task<IResult> RecordAsync(HttpContext context, ConnectionDiagnosticsRequest request, CancellationToken cancellation)
    {
        var owner = context.User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (owner is null || context.Request.Headers["X-CoreGrind-Owner"] != owner)
            return Results.Conflict();

        if (request.Events is not { Length: >= 1 and <= 12 } ||
            request.Events.Any(issue => issue is null || !issue.Valid()))
            return Results.BadRequest();

        var receivedAtUtc = time.GetUtcNow();
        var browser = BrowserDetails.From(context.Request);
        var entries = request.Events.Select(issue => issue!.ToEntry(owner, receivedAtUtc, browser)).ToArray();
        foreach (var entry in entries)
        {
            logger.LogWarning(
                "Client connection issue {Kind} for {Profile} {Model} with opcode {Opcode}, result {Result}, error type {ErrorType}. Client time {OccurredAtUtc}, received {ReceivedAtUtc}. Frontend build {FrontendBuildId}, backend build {BackendBuildId}.",
                entry.Kind, entry.Profile, entry.Model, entry.Opcode, entry.ResultCode, entry.ErrorType,
                entry.OccurredAtUtc, entry.ReceivedAtUtc, entry.FrontendBuildId, entry.BackendBuildId);
        }

        // A single atomic insert makes retries safe after a lost response or overlapping submissions.
        var rows = JsonSerializer.Serialize(entries, DatabaseJson);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO connection_diagnostics
                (id, kind, occurred_at_utc, received_at_utc, profile, model, opcode, result_code, error_type,
                 user_id, session_id, browser_family, browser_major_version, operating_system, frontend_build_id, backend_build_id)
            SELECT id, kind, occurred_at_utc, received_at_utc, profile, model, opcode, result_code, error_type,
                   user_id, session_id, browser_family, browser_major_version, operating_system, frontend_build_id, backend_build_id
            FROM jsonb_to_recordset(CAST({rows} AS jsonb)) AS events(
                id uuid, kind text, occurred_at_utc timestamptz, received_at_utc timestamptz,
                profile text, model text, opcode integer, result_code integer, error_type text,
                user_id text, session_id uuid, browser_family text, browser_major_version integer, operating_system text,
                frontend_build_id text, backend_build_id text)
            ORDER BY id
            ON CONFLICT (id) DO NOTHING
            """, cancellation);
        return Results.NoContent();
    }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
internal sealed record ConnectionDiagnosticsRequest(ConnectionIssue?[]? Events);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
internal sealed record ConnectionIssue(
    string? Kind, DateTimeOffset? OccurredAtUtc, string? Profile, string? Model,
    int? Opcode, int? Result, string? ErrorType, Guid? EventId,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid? SessionId,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? FrontendBuildId = null)
{
    public bool Valid() =>
        EventId != Guid.Empty && SessionId != Guid.Empty &&
        ApplicationBuild.IsValidClientBuild(FrontendBuildId) &&
        OccurredAtUtc is { Offset.Ticks: 0 } &&
        Profile is null or "fitnessMachine" or "heartRate" or "cyclingPower" or "speedCadence" &&
        Model is null or "stagesSb20" or "kickrBike" &&
        ErrorType is null or "NetworkError" or "NotFoundError" or "NotAllowedError" or "SecurityError"
            or "NotSupportedError" or "InvalidStateError" or "AbortError" or "Other"
            or "Disconnected" or "UnsupportedService" or "MissingPowerRange" or "MissingControlCharacteristic" &&
        (Kind switch
        {
            "ftmsUnexpectedStatus" => Opcode is 0x01 or 0x02 or 0x03 or 0x07 or 0x08 or 0x12 or 0xff && Result is null,
            "ftmsRejected" => IsCommand && Result is >= 0 and <= 255 and not 1,
            "ftmsWriteFailed" or "ftmsWriteTimeout" or "ftmsAckTimeout" => IsCommand && Result is null,
            "discoveryFailed" or "gattConnectFailed" or "sensorSetupFailed" or "linkLost"
                or "ftmsSetupFailed" or "trainerReadingsStale" => Opcode is null && Result is null,
            _ => false,
        });

    private bool IsCommand => Opcode is 0x00 or 0x05 or 0x07 or 0x08;

    public ConnectionDiagnostic ToEntry(string owner, DateTimeOffset receivedAtUtc, BrowserDetails browser)
    {
        // Omitting a null session ID preserves the normalized retry key for older tabs.
        var eventKey = EventId?.ToString("N") ?? JsonSerializer.Serialize(this);
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"{owner}\n{eventKey}"));
        return new(new Guid(hash.AsSpan(0, 16)), Kind!, OccurredAtUtc!.Value, receivedAtUtc,
            Profile, Model, Opcode, Result, ErrorType, owner, SessionId, browser.Family, browser.MajorVersion,
            browser.OperatingSystem, FrontendBuildId, ApplicationBuild.BuildId);
    }
}
