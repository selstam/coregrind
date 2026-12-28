using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.WebUtilities;

namespace CoreGrind.Api.Integrations;

internal sealed record StravaOptions(string? ClientId, string? ClientSecret, string? CallbackUrl, string? WebhookSecret)
{
    public bool Configured => !string.IsNullOrWhiteSpace(ClientSecret) &&
        long.TryParse(ClientId, NumberStyles.None, CultureInfo.InvariantCulture, out var id) && id > 0 &&
        Uri.TryCreate(CallbackUrl, UriKind.Absolute, out var uri) && uri.UserInfo.Length == 0 &&
        (uri.Scheme == "https" || (uri.Scheme == "http" && uri.IsLoopback)) &&
        uri.AbsolutePath == "/api/v1/account/integrations/strava/callback" &&
        uri.Query.Length == 0 && uri.Fragment.Length == 0;
}

internal sealed record StravaToken(
    [property: JsonPropertyName("access_token")] string Access,
    [property: JsonPropertyName("refresh_token")] string Refresh,
    [property: JsonPropertyName("expires_at")] long ExpiresAt,
    [property: JsonPropertyName("athlete")] StravaAthlete? Athlete,
    [property: JsonPropertyName("scope")] string? Scope)
{
    public bool Valid => !string.IsNullOrWhiteSpace(Access) && !string.IsNullOrWhiteSpace(Refresh) &&
        ExpiresAt is > 0 and <= 253402300799;
}

internal sealed record StravaAthlete(long Id);
internal sealed record StravaValidationError(string? Field);

internal sealed record StravaUpload(long Id, [property: JsonPropertyName("activity_id")] long? ActivityId,
    string? Error, string? Message, StravaValidationError[]? Errors);

internal sealed class StravaClient(HttpClient http, StravaOptions options)
{
    public const string Destination = "strava";
    public const string WriteScope = "activity:write";
    private const string Root = "https://www.strava.com";
    private const string Uploads = Root + "/api/v3/uploads";

    public string AuthorizeUrl(string state) => QueryHelpers.AddQueryString(Root + "/oauth/authorize",
        new Dictionary<string, string?>
        {
            ["client_id"] = options.ClientId, ["redirect_uri"] = options.CallbackUrl,
            ["response_type"] = "code", ["scope"] = WriteScope, ["state"] = state
        });

    public static bool CanWrite(string? scopes) => scopes?.Split([' ', ','], StringSplitOptions.RemoveEmptyEntries)
        .Contains(WriteScope, StringComparer.Ordinal) == true;

    public Task<StravaToken?> Exchange(string code, CancellationToken ct) =>
        Token("authorization_code", "code", code, ct);

    public Task<StravaToken?> Refresh(string token, CancellationToken ct) =>
        Token("refresh_token", "refresh_token", token, ct);

    private async Task<StravaToken?> Token(string grant, string field, string value, CancellationToken ct)
    {
        using var form = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["client_id"] = options.ClientId!, ["client_secret"] = options.ClientSecret!,
            ["grant_type"] = grant, [field] = value
        });
        using var response = await http.PostAsync(Root + "/api/v3/oauth/token", form, ct);
        if (response.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
            return null;
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<StravaToken>(ct);
    }

    public async Task Revoke(string token, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, Root + "/oauth/revoke");
        request.Headers.Authorization = new AuthenticationHeaderValue("Basic",
            Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes($"{options.ClientId}:{options.ClientSecret}")));
        request.Content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["token"] = token, ["token_type_hint"] = "refresh_token"
        });
        using var response = await http.SendAsync(request, ct);
        response.EnsureSuccessStatusCode();
    }

    public async Task<(HttpStatusCode Status, StravaUpload? Upload)> Submit(
        string token, Guid activityId, string name, byte[] fit, CancellationToken ct)
    {
        const string prefix = "CoreGrind: ";
        var stravaName = name.StartsWith(prefix, StringComparison.Ordinal) ? name : prefix + name;
        var externalId = $"coregrind-{activityId:N}.fit";
        using var request = new HttpRequestMessage(HttpMethod.Post, Uploads);
        using var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(fit);
        file.Headers.ContentType = new MediaTypeHeaderValue("application/vnd.ant.fit");
        form.Add(file, "file", externalId);
        form.Add(new StringContent("fit"), "data_type");
        form.Add(new StringContent(externalId), "external_id");
        form.Add(new StringContent(stravaName), "name");
        form.Add(new StringContent("1"), "trainer");
        request.Content = form;
        return await Send(request, token, ct);
    }

    public async Task<(HttpStatusCode Status, StravaUpload? Upload)> Check(string token, long uploadId, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, $"{Uploads}/{uploadId.ToString(CultureInfo.InvariantCulture)}");
        return await Send(request, token, ct);
    }

    private async Task<(HttpStatusCode, StravaUpload?)> Send(HttpRequestMessage request, string token, CancellationToken ct)
    {
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(http.Timeout);
        var responseToken = timeout.Token;
        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, responseToken);
        if (response.IsSuccessStatusCode)
            return (response.StatusCode, await response.Content.ReadFromJsonAsync<StravaUpload>(responseToken));

        if (request.Method == HttpMethod.Post &&
            response.StatusCode is (HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity) &&
            response.Content.Headers.ContentType?.MediaType == "application/json")
        {
            try
            {
                await response.Content.LoadIntoBufferAsync(16 * 1024, responseToken);
                return (response.StatusCode, await response.Content.ReadFromJsonAsync<StravaUpload>(responseToken));
            }
            catch (Exception exception) when (exception is HttpRequestException or System.Text.Json.JsonException ||
                exception is OperationCanceledException && !ct.IsCancellationRequested)
            {
                // The HTTP status still identifies the rejection when the error body is unavailable.
            }
        }
        return (response.StatusCode, null);
    }

    public static long? DuplicateActivityId(string? error)
    {
        if (error is null) return null;
        var match = Regex.Match(error, @"\bduplicate of activity ([0-9]+)\b",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(50));
        return match.Success && long.TryParse(match.Groups[1].Value, CultureInfo.InvariantCulture, out var id) && id > 0 ? id : null;
    }
}
