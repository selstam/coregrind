namespace CoreGrind.Infrastructure.Accounts;

public sealed class ActivityBluetoothDebugBatch
{
    public string UserId { get; set; } = "";
    public Guid ActivityId { get; set; }
    public Guid Id { get; set; }
    public string EventsJson { get; set; } = "";
    public DateTimeOffset ReceivedAtUtc { get; set; }
    public string? FrontendBuildId { get; set; }
    public string? BackendBuildId { get; set; }
}
