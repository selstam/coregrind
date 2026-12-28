using System.Text.Encodings.Web;
using System.Text.RegularExpressions;

namespace CoreGrind.Infrastructure.Email;

internal static partial class EmailTemplateRenderer
{
    public static RenderedEmail? Render(
        EmailTemplate template, IReadOnlyDictionary<string, string> values, Uri? siteOrigin)
    {
        try
        {
            var subject = Substitute(template.Subject, values, html: false, siteOrigin: null);
            var text = Substitute(template.TextBody, values, html: false, siteOrigin: null);
            var html = Substitute(template.HtmlBody, values, html: true, siteOrigin: siteOrigin);
            if (string.IsNullOrWhiteSpace(subject) || subject.Length > 255 || subject.Any(char.IsControl) ||
                string.IsNullOrWhiteSpace(text) || string.IsNullOrWhiteSpace(html))
                return null;
            return new RenderedEmail(subject, html, text);
        }
        catch (FormatException)
        {
            return null;
        }
    }

    private static string Substitute(
        string template, IReadOnlyDictionary<string, string> values, bool html, Uri? siteOrigin) =>
        Placeholder().Replace(template, match =>
        {
            if (match.Groups["image"].Success)
                return ResolveImageUrl(match.Groups["image"].Value, siteOrigin);
            var name = match.Groups["name"].Value;
            if (name == "appName") return "CoreGrind";
            if (name.Length == 0 || !values.TryGetValue(name, out var value) || value is null)
                throw new FormatException("Invalid email template placeholder.");
            if (name.EndsWith("Url", StringComparison.Ordinal) &&
                (!Uri.TryCreate(value, UriKind.Absolute, out var url) ||
                    url.Scheme is not ("https" or "http") || url.Host.Length == 0 ||
                    url.UserInfo.Length != 0 || value.Contains('\\') ||
                    value.Any(char.IsWhiteSpace) || value.Any(char.IsControl)))
                throw new FormatException("Invalid email template URL.");
            return html ? HtmlEncoder.Default.Encode(value) : value;
        });

    private static string ResolveImageUrl(string descriptor, Uri? siteOrigin)
    {
        var path = descriptor.Trim();
        if (path.Length >= 2 && path[0] == '<' && path[^1] == '>')
            path = path[1..^1].Trim();
        if (siteOrigin is null || path.Length is 0 or > 512 ||
            path.Any(c => char.IsControl(c) || c is ':' or '\\' or '?' or '#' or '%' or '<' or '>' or '"' or '\''))
            throw new FormatException("Invalid email template image URL.");

        var segments = (path[0] == '/' ? path[1..] : path).Split('/');
        if (segments.Any(segment => segment.Trim() is "" or "." or ".."))
            throw new FormatException("Invalid email template image path.");

        var escapedPath = string.Join('/', segments.Select(Uri.EscapeDataString));
        return HtmlEncoder.Default.Encode(new Uri(siteOrigin, escapedPath).AbsoluteUri);
    }

    [GeneratedRegex(@"\{\{\s*(?:(?<name>[A-Za-z][A-Za-z0-9_]*)|image:\s*(?<image>[^{}]+?))\s*\}\}|\{\{|\}\}")]
    private static partial Regex Placeholder();
}

internal sealed record RenderedEmail(string Subject, string HtmlBody, string TextBody);
