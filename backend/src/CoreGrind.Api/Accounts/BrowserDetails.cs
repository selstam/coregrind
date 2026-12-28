using System.Globalization;
using System.Text.RegularExpressions;

namespace CoreGrind.Api.Accounts;

internal readonly partial record struct BrowserDetails(string? Family, int? MajorVersion, string? OperatingSystem)
{
    // Test specific products before the compatibility tokens they also send.
    private static readonly (string Token, string Family)[] Products =
    [
        ("EdgiOS", "Edge"), ("EdgA", "Edge"), ("Edg", "Edge"), ("Edge", "Edge"),
        ("OPiOS", "Opera"), ("OPR", "Opera"), ("Opera", "Opera"),
        ("SamsungBrowser", "Samsung Internet"), ("FxiOS", "Firefox"), ("Firefox", "Firefox"),
        ("CriOS", "Chrome"), ("Chrome", "Chrome"), ("HeadlessChrome", "Headless Chrome"), ("Chromium", "Chromium"),
    ];

    public static BrowserDetails From(HttpRequest request)
    {
        var agent = request.Headers.UserAgent.ToString();
        if (agent.Length is 0 or > 1024) return default;

        var os = agent switch
        {
            _ when agent.Contains("Android", StringComparison.Ordinal) => "Android",
            _ when agent.Contains("iPhone", StringComparison.Ordinal) ||
                   agent.Contains("iPad", StringComparison.Ordinal) ||
                   agent.Contains("iPod", StringComparison.Ordinal) => "iOS",
            _ when agent.Contains("CrOS", StringComparison.Ordinal) => "ChromeOS",
            _ when agent.Contains("Windows", StringComparison.Ordinal) => "Windows",
            _ when agent.Contains("Macintosh", StringComparison.Ordinal) => "macOS",
            _ when agent.Contains("Linux", StringComparison.Ordinal) => "Linux",
            _ => null,
        };
        var tokens = ProductVersion().Matches(agent);
        foreach (var (token, family) in Products)
        {
            var version = ReadVersion(tokens, token);
            if (version.HasValue) return new(family, version, os);
        }
        var safari = agent.Contains("Safari/", StringComparison.Ordinal) ? ReadVersion(tokens, "Version") : null;
        return new(safari.HasValue ? "Safari" : null, safari, os);
    }

    private static int? ReadVersion(MatchCollection tokens, string product)
    {
        foreach (Match token in tokens)
            if (token.Groups[1].Value == product &&
                int.TryParse(token.Groups[2].ValueSpan, NumberStyles.None, CultureInfo.InvariantCulture, out var version))
                return version;
        return null;
    }

    [GeneratedRegex(@"\b([A-Za-z]+)/(\d{1,5})(?=[.\s;)]|$)", RegexOptions.CultureInvariant)]
    private static partial Regex ProductVersion();
}
