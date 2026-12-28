namespace CoreGrind.Infrastructure.Accounts;

public sealed class RideCheerState
{
    public Guid Id { get; set; }
    public required string OwnerId { get; set; }
    public DateTimeOffset StartedAtUtc { get; set; }
    public int Total { get; set; }
    public bool Ended { get; set; }
}

public sealed class RideCheerRequest
{
    public Guid RideId { get; set; }
    public required string OwnerId { get; set; }
    public required string ViewerId { get; set; }
    public Guid RequestId { get; set; }
    public DateTimeOffset AcceptedAtUtc { get; set; }
}
