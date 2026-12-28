namespace CoreGrind.Infrastructure.Accounts;

public sealed class InvitationTicket
{
    public Guid Id { get; set; }
    public required string Digest { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }
    public DateTimeOffset? RedeemedAtUtc { get; set; }
    public string? RedeemedByUsername { get; set; }
    public DateTimeOffset? RevokedAtUtc { get; set; }
}
