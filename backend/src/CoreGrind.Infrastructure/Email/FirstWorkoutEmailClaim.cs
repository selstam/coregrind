namespace CoreGrind.Infrastructure.Email;

/// <summary>Durable at-most-once marker for a rider's first-workout email.</summary>
public sealed class FirstWorkoutEmailClaim
{
    public string UserId { get; set; } = "";
    public DateTimeOffset ClaimedAtUtc { get; set; }
}
