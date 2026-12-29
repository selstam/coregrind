namespace CoreGrind.Infrastructure.Email;

/// <summary>The latest inactivity reminder to a rider and how many were sent since they were last active.</summary>
public sealed class InactivityReminder
{
    public string UserId { get; set; } = "";
    public DateTimeOffset LastSentAtUtc { get; set; }
    public int SentCount { get; set; }
}
