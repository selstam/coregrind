namespace CoreGrind.Infrastructure.Accounts;

public sealed class EmailPreference
{
    public required string UserId { get; set; }
    public required string Category { get; set; }
    public bool Enabled { get; set; }
}
