namespace CoreGrind.Infrastructure.Email;

/// <summary>Durable at-most-once marker for the reminder to complete a first workout.</summary>
public sealed class FirstWorkoutReminderClaim
{
    public string UserId { get; set; } = "";
    public DateTimeOffset ClaimedAtUtc { get; set; }
}
