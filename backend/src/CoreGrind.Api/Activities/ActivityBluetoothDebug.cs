using System.Text.Json;
using System.Text.Json.Serialization;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Activities;

public static partial class ActivityEndpoints
{
    private const int BluetoothDebugBodyLimit = 64 * 1024;
    private const int BluetoothDebugPageSize = 10;

    private static async Task<IResult> SaveBluetoothDebug(Guid id, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var request = context.Request;
        if (id == Guid.Empty || !request.HasJsonContentType()) return Results.BadRequest();
        if (request.ContentLength > BluetoothDebugBodyLimit) return Results.StatusCode(413);
        if (context.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size)
            size.MaxRequestBodySize = BluetoothDebugBodyLimit;
        BluetoothDebugUpload? upload;
        try { upload = await request.ReadFromJsonAsync<BluetoothDebugUpload>(ct); }
        catch (JsonException) { return Results.BadRequest(); }
        catch (BadHttpRequestException error) { return Results.StatusCode(error.StatusCode); }
        if (upload is not { Version: 1, Events.Length: >= 1 and <= 128 } || upload.Id == Guid.Empty ||
            !ApplicationBuild.IsValidClientBuild(upload.FrontendBuildId) ||
            upload.Events.Any(item => item is null || !item.IsValid()))
            return Results.BadRequest();

        var owner = Owner(context);
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        // Serialize the quotas and retry check with other uploads and retention for this account.
        await BluetoothDebugQuota.LockAsync(db, owner, ct);
        var batches = db.ActivityBluetoothDebugBatches.Where(batch => batch.UserId == owner && batch.ActivityId == id);
        if (await batches.AnyAsync(batch => batch.Id == upload.Id, ct)) return Results.NoContent();
        if (!await db.RiderProfiles.AnyAsync(profile =>
                profile.UserId == owner && profile.Values.BluetoothDebugEnabled == true, ct))
            return Results.StatusCode(403);
        if (await batches.CountAsync(ct) >= BluetoothDebugQuota.RideBatchLimit) return Results.StatusCode(413);
        // Leave room for this batch, never evicting the ride being uploaded.
        await BluetoothDebugQuota.TrimAsync(db, owner, BluetoothDebugQuota.AccountBatchLimit - 1, keep: id, ct);
        db.ActivityBluetoothDebugBatches.Add(new()
        {
            UserId = owner,
            ActivityId = id,
            Id = upload.Id,
            ReceivedAtUtc = DateTimeOffset.UtcNow,
            EventsJson = JsonSerializer.Serialize(upload.Events, BluetoothDebugJson),
            FrontendBuildId = upload.FrontendBuildId,
            BackendBuildId = ApplicationBuild.BuildId,
        });
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return Results.NoContent();
    }

    private static readonly JsonSerializerOptions BluetoothDebugJson = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingDefault,
    };

    private static async Task<IResult> ReadBluetoothDebug(Guid id, int? offset, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        if (offset is < 0 or > BluetoothDebugQuota.RideBatchLimit) return Results.BadRequest();
        var owner = Owner(context);
        if (!await db.Activities.AnyAsync(activity => activity.UserId == owner && activity.Id == id, ct))
            return Results.NotFound();
        var query = db.ActivityBluetoothDebugBatches.AsNoTracking().Where(batch => batch.UserId == owner && batch.ActivityId == id);
        var batches = await query.OrderBy(batch => batch.ReceivedAtUtc).ThenBy(batch => batch.Id)
            .Skip(offset ?? 0).Take(BluetoothDebugPageSize + 1)
            .Select(batch => new { batch.EventsJson, batch.FrontendBuildId, batch.BackendBuildId }).ToListAsync(ct);
        var page = batches.Take(BluetoothDebugPageSize);
        context.Response.Headers.CacheControl = "private, no-store";
        return Results.Ok(new
        {
            events = page.SelectMany(batch => JsonSerializer.Deserialize<JsonElement[]>(batch.EventsJson)!),
            builds = page.Select(batch => new { batch.FrontendBuildId, batch.BackendBuildId }).Distinct(),
            nextOffset = batches.Count > BluetoothDebugPageSize ? (offset ?? 0) + BluetoothDebugPageSize : (int?)null,
        });
    }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
internal sealed record BluetoothDebugUpload(int Version, Guid Id, BluetoothDebugEvent?[]? Events, string? FrontendBuildId);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
internal sealed record BluetoothDebugEvent(
    DateTimeOffset TimestampUtc, double MonotonicMilliseconds, Guid Capture,
    string Kind, int? Device, string? PacketHex, int? PacketBytes, Dictionary<string, JsonElement>? Fields)
{
    internal bool IsValid() =>
        TimestampUtc != default && TimestampUtc.Offset == TimeSpan.Zero &&
        double.IsFinite(MonotonicMilliseconds) && MonotonicMilliseconds >= 0 &&
        Capture != Guid.Empty && Device is null or >= 1 and <= 4096 &&
        ValidKind() && ValidPacket() &&
        (Fields is null || Fields.Count <= 12 && Fields.All(pair => ValidField(pair.Key, pair.Value)));

    private bool ValidPacket() => PacketHex is null
        ? PacketBytes is null
        : (Kind is "ftms.features.read" or "ftms.powerRange.read" or "ftms.indoorBikeData.notification"
            or "ftms.controlPoint.write" or "ftms.controlPoint.indication" or "ftms.machineStatus.notification") &&
            PacketBytes is >= 0 and <= 512 && PacketHex.Length == Math.Min(PacketBytes.Value, 64) * 2 &&
            PacketHex.All(char.IsAsciiHexDigit);

    private bool ValidKind() => Kind is
        "bluetooth.chooserOpened" or "bluetooth.deviceSelected" or "bluetooth.fault" or
        "gatt.connect" or "gatt.connected" or "gatt.disconnected" or "gatt.disconnectRequested" or "gatt.subscribed" or
        "ftms.features.read" or "ftms.powerRange.read" or "ftms.indoorBikeData.decoded" or "ftms.indoorBikeData.invalid" or
        "ftms.indoorBikeData.notification" or "ftms.controlPoint.indication" or "ftms.controlPoint.write" or
        "ftms.controlPoint.writeComplete" or "ftms.machineStatus.notification" or "ftms.release.failed" or
        "selectedPower.reading" or
        "workout.closed" or "workout.opened" or "workout.command" or "erg.active" or "erg.enableRequested" or
        "erg.stopRequested" or "erg.workoutPageLeft" or "erg.chooseTrainer" or "erg.trainerControlUnavailable" or
        "erg.intervalErgOff" or "erg.trainerTargetUnavailable";

    private static bool ValidField(string key, JsonElement value) => key switch
    {
        "powerWatts" or "cadenceRpm" or "speedMetersPerSecond" or "targetWatts" or "acknowledgedTargetWatts" =>
            value.ValueKind == JsonValueKind.Null ||
            value.ValueKind == JsonValueKind.Number && value.TryGetDouble(out var measurement) && double.IsFinite(measurement),
        "opcode" or "expectedOpcode" or "result" => value.ValueKind == JsonValueKind.Number && value.TryGetByte(out _),
        "ergOffsetSeconds" => value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var offset) &&
            offset is 0 or -1 or -2,
        "connectionId" => value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out _),
        "fault" or "targetPowerSupported" => value.ValueKind is JsonValueKind.True or JsonValueKind.False,
        _ => value.ValueKind == JsonValueKind.String && ValidLabel(key, value.GetString()),
    };

    private static bool ValidLabel(string key, string? value) => key switch
    {
        "sourceKind" => value is "physical" or "virtual",
        "profile" => value is "fitnessMachine" or "heartRate" or "cyclingPower" or "speedCadence",
        "model" => value is "kickrBike" or "stagesSb20",
        "mode" => value is "heartRate" or "all" or "cycling",
        "commandName" => value is "Request Control" or "Set Target Resistance Level" or "Set Target Power"
            or "Start or Resume" or "Stop" or "Set Indoor Bike Simulation Parameters",
        "action" => value is "start" or "cancel" or "pause" or "resume" or "end" or "endRamp",
        "reason" => value is "manual" or "autoPause" or "ftpFreeSpin" or "recovered" or "account" or "storage",
        "kind" => value is "discoveryFailed" or "gattConnectFailed" or "sensorSetupFailed" or "linkLost" or "ftmsSetupFailed"
            or "ftmsWriteFailed" or "ftmsWriteTimeout" or "ftmsAckTimeout" or "ftmsRejected"
            or "ftmsUnexpectedStatus" or "trainerReadingsStale",
        "errorType" => value is "NetworkError" or "NotFoundError" or "NotAllowedError" or "SecurityError" or "NotSupportedError"
            or "InvalidStateError" or "AbortError" or "Other" or "Disconnected" or "UnsupportedService"
            or "MissingPowerRange" or "MissingControlCharacteristic",
        _ => false,
    };
}
