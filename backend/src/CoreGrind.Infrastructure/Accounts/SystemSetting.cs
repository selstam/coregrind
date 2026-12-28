namespace CoreGrind.Infrastructure.Accounts;

public sealed class SystemSetting
{
    public const string OpenRegistrationKey = "accounts.openRegistration";
    public const string InstanceNameKey = "instance.name";
    public const int InstanceNameMaxLength = 80;

    public required string Key { get; set; }
    public string? ValueJson { get; set; }
}
