namespace CoreGrind.Infrastructure.Email;

public sealed class PublicSiteOrigin
{
    private PublicSiteOrigin(Uri? address) => Address = address;

    public Uri? Address { get; }

    public static PublicSiteOrigin Parse(string? input, bool development) =>
        new(Uri.TryCreate(input?.Trim(), UriKind.Absolute, out var url) &&
            (url.Scheme == "https" || (development && url.Scheme == "http" && url.IsLoopback)) &&
            url.Host.Length != 0 && url.AbsolutePath == "/" && url.UserInfo.Length == 0 &&
            url.Query.Length == 0 && url.Fragment.Length == 0 ? url : null);
}
