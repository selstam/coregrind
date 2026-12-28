namespace CoreGrind.Core.Profiles;

public sealed class FriendRequest
{
    public Guid Id { get; set; }
    public string FirstUserId { get; set; } = "";
    public string SecondUserId { get; set; } = "";
    public bool RequestedByFirst { get; set; }
    public bool Accepted { get; set; }
}
