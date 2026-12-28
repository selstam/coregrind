using System.Text.Json;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Activities;

/// <summary>
/// Downloads every stored Bluetooth debug event for one ride as a single JSON file. The rider uses it from
/// their own ride; admins use it from user administration. Batches are streamed in received order because a
/// ride can hold up to 2,048 batches.
/// </summary>
internal static class BluetoothDebugExport
{
    private const int FlushBytes = 64 * 1024;

    public static async Task<IResult> Download(HttpContext context, AccountDbContext db, string userId,
        Guid activityId, CancellationToken ct)
    {
        var batches = db.ActivityBluetoothDebugBatches.AsNoTracking()
            .Where(batch => batch.UserId == userId && batch.ActivityId == activityId);
        if (!await batches.AnyAsync(ct)) return Results.NotFound();
        var name = await db.Activities.AsNoTracking()
            .Where(activity => activity.UserId == userId && activity.Id == activityId)
            .Select(activity => activity.Name).FirstOrDefaultAsync(ct);
        context.Response.Headers.CacheControl = "private, no-store";
        return Results.Stream(stream => Write(stream, batches, userId, activityId, name, ct),
            "application/json", $"coregrind-bluetooth-debug-{activityId}.json");
    }

    private static async Task Write(Stream stream, IQueryable<ActivityBluetoothDebugBatch> batches, string userId,
        Guid activityId, string? name, CancellationToken ct)
    {
        await using var writer = new Utf8JsonWriter(stream);
        writer.WriteStartObject();
        writer.WriteNumber("version", 1);
        writer.WriteString("userId", userId);
        writer.WriteString("activityId", activityId);
        writer.WriteString("activityName", name);
        writer.WriteString("exportedAtUtc", DateTimeOffset.UtcNow);
        writer.WriteStartArray("events");
        var builds = new List<(string? Frontend, string? Backend)>();
        var ordered = batches.OrderBy(batch => batch.ReceivedAtUtc).ThenBy(batch => batch.Id)
            .Select(batch => new { batch.EventsJson, batch.FrontendBuildId, batch.BackendBuildId });
        await foreach (var batch in ordered.AsAsyncEnumerable().WithCancellation(ct))
        {
            if (!builds.Contains((batch.FrontendBuildId, batch.BackendBuildId)))
                builds.Add((batch.FrontendBuildId, batch.BackendBuildId));
            using var events = JsonDocument.Parse(batch.EventsJson);
            foreach (var item in events.RootElement.EnumerateArray()) item.WriteTo(writer);
            if (writer.BytesPending >= FlushBytes) await writer.FlushAsync(ct);
        }
        writer.WriteEndArray();
        writer.WriteStartArray("builds");
        foreach (var (frontend, backend) in builds)
        {
            writer.WriteStartObject();
            writer.WriteString("frontendBuildId", frontend);
            writer.WriteString("backendBuildId", backend);
            writer.WriteEndObject();
        }
        writer.WriteEndArray();
        writer.WriteEndObject();
        await writer.FlushAsync(ct);
    }
}
