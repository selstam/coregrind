namespace CoreGrind.Core.Activities;

public enum DeliveryState
{
    Queued, Submitting, Processing, Sent, Failed, NeedsConnection, Unconfirmed
}

public sealed class ActivityDelivery
{
    public string UserId { get; set; } = "";
    public Guid ActivityId { get; set; }
    public string Destination { get; set; } = "";
    public string DestinationAccountId { get; set; } = "";
    public DeliveryState State { get; set; }
    public DateTimeOffset DueAtUtc { get; set; }
    public string? UploadId { get; set; }
    public string? RemoteActivityId { get; set; }
    public DateTimeOffset? ProviderIdsExpireAtUtc { get; set; }
    public int Checks { get; set; }
    public string? FailureReason { get; set; }
}

public sealed class IntegrationConnection
{
    public string UserId { get; set; } = "";
    public string Destination { get; set; } = "";
    public string AccountId { get; set; } = "";
    public string ProtectedAccessToken { get; set; } = "";
    public string ProtectedRefreshToken { get; set; } = "";
    public DateTimeOffset ExpiresAtUtc { get; set; }
    public DateTimeOffset ConnectedAtUtc { get; set; }
}
