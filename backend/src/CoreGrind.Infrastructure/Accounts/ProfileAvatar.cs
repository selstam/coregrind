namespace CoreGrind.Infrastructure.Accounts;

public sealed class ProfileAvatar
{
    public required string UserId { get; set; }
    public required Guid Version { get; set; }
    public required byte[] Image { get; set; }
}
