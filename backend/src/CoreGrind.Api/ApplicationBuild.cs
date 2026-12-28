using System.Reflection;
using System.Text.RegularExpressions;

namespace CoreGrind.Api;

internal static partial class ApplicationBuild
{
    private static readonly string[] InformationalVersion =
        typeof(Program).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()!
            .InformationalVersion.Split('+', 2);

    public static string Version { get; } = InformationalVersion[0];
    public static string? CommitSha { get; } = InformationalVersion.Length == 2 &&
        RevisionPattern().IsMatch(InformationalVersion[1]) ? InformationalVersion[1] : null;
    public static string BuildId { get; } = $"{Version}-{CommitSha ?? "dev"}";

    public static bool IsValidClientBuild(string? value) =>
        value is null || value.Length <= 128 && BuildIdPattern().IsMatch(value);

    [GeneratedRegex(@"\A(?:[0-9a-f]{40}|[0-9a-f]{64})\z")]
    private static partial Regex RevisionPattern();

    [GeneratedRegex(@"\A[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?-(?:[0-9a-f]{40}|[0-9a-f]{64}|dev)\z")]
    private static partial Regex BuildIdPattern();
}
