using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using CoreGrind.Api.Activities;
using CoreGrind.Core.Activities;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Integrations;

internal sealed class StravaConnection(AccountDbContext db, StravaClient strava, IDataProtectionProvider protection)
{
    private IDataProtector Tokens(string owner) => protection.CreateProtector("CoreGrind.Strava.Tokens.v1", owner);

    public Task<IntegrationConnection?> Find(string owner, CancellationToken ct) =>
        db.IntegrationConnections.SingleOrDefaultAsync(c => c.UserId == owner && c.Destination == StravaClient.Destination, ct);

    public void SetTokens(IntegrationConnection connection, StravaToken token)
    {
        var protector = Tokens(connection.UserId);
        connection.ProtectedAccessToken = protector.Protect(token.Access);
        connection.ProtectedRefreshToken = protector.Protect(token.Refresh);
        connection.ExpiresAtUtc = DateTimeOffset.FromUnixTimeSeconds(token.ExpiresAt);
    }

    public async Task<string?> Access(IntegrationConnection connection, CancellationToken ct)
    {
        var protector = Tokens(connection.UserId);
        try
        {
            if (connection.ExpiresAtUtc > DateTimeOffset.UtcNow.AddMinutes(2))
                return protector.Unprotect(connection.ProtectedAccessToken);

            var token = await strava.Refresh(protector.Unprotect(connection.ProtectedRefreshToken), ct);
            if (token is { Valid: true } && (token.Scope is null || StravaClient.CanWrite(token.Scope)))
            {
                SetTokens(connection, token);
                return token.Access;
            }
        }
        catch (CryptographicException)
        {
            // A missing key requires a new connection.
        }
        db.IntegrationConnections.Remove(connection);
        return null;
    }

    public async Task Disconnect(IntegrationConnection connection, CancellationToken ct)
    {
        try { await strava.Revoke(Tokens(connection.UserId).Unprotect(connection.ProtectedRefreshToken), ct); }
        catch (CryptographicException) { /* Stale credential after key loss. */ }
        db.IntegrationConnections.Remove(connection);
    }
}

internal sealed class StravaDestination(AccountDbContext db, StravaClient strava, StravaConnection connections) : IActivityDestination
{
    public string Key => StravaClient.Destination;

    public async Task Deliver(ActivityDelivery delivery, CancellationToken ct)
    {
        if (delivery.UploadId is not null && delivery.ProviderIdsExpireAtUtc <= DateTimeOffset.UtcNow)
        {
            delivery.UploadId = null;
            delivery.ProviderIdsExpireAtUtc = null;
            delivery.State = DeliveryState.Unconfirmed;
            return;
        }
        var connection = await connections.Find(delivery.UserId, ct);
        if (connection is null || connection.AccountId != delivery.DestinationAccountId)
        {
            delivery.State = DeliveryState.NeedsConnection;
            return;
        }

        string? token;
        try { token = await connections.Access(connection, ct); }
        catch (Exception exception) when (RequestFailed(exception, ct))
        {
            delivery.State = DeliveryState.Failed;
            delivery.FailureReason = "CoreGrind could not refresh the Strava connection. Try again.";
            return;
        }
        if (token is null)
        {
            await ForgetRevokedAccount(delivery, connection, ct);
            return;
        }

        var submitting = delivery.State == DeliveryState.Submitting;
        (HttpStatusCode Status, StravaUpload? Upload) response;
        if (submitting)
        {
            var fit = await SavedActivityFit.Load(db, delivery.UserId, delivery.ActivityId, ct);
            if (fit is null)
            {
                delivery.State = DeliveryState.Failed;
                delivery.FailureReason = "CoreGrind could not find the saved activity.";
                return;
            }
            try { response = await strava.Submit(token, delivery.ActivityId, fit.Name, fit.Bytes, ct); }
            catch (Exception exception) when (RequestFailed(exception, ct))
            {
                delivery.State = DeliveryState.Unconfirmed;
                return;
            }
        }
        else
        {
            try
            {
                response = await strava.Check(token, long.Parse(delivery.UploadId!, CultureInfo.InvariantCulture), ct);
            }
            catch (Exception exception) when (RequestFailed(exception, ct))
            {
                ScheduleCheck(delivery);
                return;
            }
        }
        if (response.Status is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            db.IntegrationConnections.Remove(connection);
            await ForgetRevokedAccount(delivery, connection, ct);
            return;
        }
        ApplyResponse(delivery, response, submitting, token);
    }

    private async Task ForgetRevokedAccount(ActivityDelivery delivery, IntegrationConnection connection, CancellationToken ct)
    {
        await IntegrationEndpoints.ClearConnectionData(db, connection, ct, delivery.ActivityId);
        delivery.State = delivery.UploadId is null ? DeliveryState.NeedsConnection : DeliveryState.Unconfirmed;
        delivery.DestinationAccountId = "";
        delivery.UploadId = null;
        delivery.ProviderIdsExpireAtUtc = null;
    }

    private static void ApplyResponse(ActivityDelivery delivery,
        (HttpStatusCode Status, StravaUpload? Upload) response, bool submitting, string accessToken)
    {
        if (response.Upload is { } upload)
        {
            var activityId = upload.ActivityId is > 0 ? upload.ActivityId : StravaClient.DuplicateActivityId(upload.Error);
            if (activityId is > 0)
            {
                delivery.RemoteActivityId = activityId.Value.ToString(CultureInfo.InvariantCulture);
                delivery.UploadId = null;
                delivery.ProviderIdsExpireAtUtc = DateTimeOffset.UtcNow.AddHours(167);
                delivery.State = DeliveryState.Sent;
                delivery.FailureReason = null;
                return;
            }
            if (!string.IsNullOrEmpty(upload.Error))
            {
                // A definite provider rejection permits a new explicit upload attempt.
                delivery.UploadId = null;
                delivery.ProviderIdsExpireAtUtc = null;
                delivery.State = DeliveryState.Failed;
                delivery.FailureReason = FailureReason(response.Status, upload, accessToken);
                return;
            }
            if (upload.Id > 0 && (int)response.Status < 300)
            {
                delivery.ProviderIdsExpireAtUtc ??= DateTimeOffset.UtcNow.AddHours(167);
                delivery.UploadId = upload.Id.ToString(CultureInfo.InvariantCulture);
                ScheduleCheck(delivery);
                return;
            }
        }

        if (!submitting)
        {
            ScheduleCheck(delivery);
            return;
        }
        delivery.State = (int)response.Status is >= 400 and < 500 && response.Status != HttpStatusCode.RequestTimeout
            ? DeliveryState.Failed : DeliveryState.Unconfirmed;
        if (delivery.State == DeliveryState.Failed)
            delivery.FailureReason = FailureReason(response.Status, response.Upload, accessToken);
    }

    private static string FailureReason(HttpStatusCode status, StravaUpload? upload, string accessToken)
    {
        if (status == HttpStatusCode.TooManyRequests)
            return "Strava's API rate limit was reached. Try again later.";
        if (upload?.Errors?.Any(error => error?.Field == "trainer") == true)
            return "Strava rejected the indoor trainer setting in the upload.";
        var details = PlainUploadError(upload?.Error ?? upload?.Message, accessToken);
        if (details.Length > 0)
            return (int)status >= 400 ? $"Strava (HTTP {(int)status}): {details}" : $"Strava: {details}";
        if (upload?.Errors?.Any(error => error?.Field is "file" or "data_type") == true)
            return "Strava could not process the FIT file.";
        return (int)status >= 400
            ? $"Strava rejected the upload (HTTP {(int)status})."
            : "Strava reported an error while processing the upload.";
    }

    private static string PlainUploadError(string? error, string accessToken)
    {
        if (string.IsNullOrWhiteSpace(error)) return "";
        var text = WebUtility.HtmlDecode(error);
        if (accessToken.Length > 0) text = text.Replace(accessToken, "[redacted]", StringComparison.Ordinal);
        // Strava can return escaped HTML. Display an excerpt as text on the owner's delivery only.
        text = Regex.Replace(text[..Math.Min(text.Length, 4096)], "<[^>]*>", " ", RegexOptions.NonBacktracking);
        text = Regex.Replace(text, @"https?://\S+|[\w.%+\-]+@[\w.\-]+|\b(?:Bearer\s+|(?:access[_\-]?token|refresh[_\-]?token|client[_\-]?secret)\s*[:=]\s*)[^\s,;]+|\b[A-Fa-f0-9]{32,}\b",
            "[redacted]", RegexOptions.IgnoreCase | RegexOptions.NonBacktracking);
        text = Regex.Replace(text, @"[\s\p{Cc}\p{Cf}]+", " ", RegexOptions.NonBacktracking).Trim();
        const int excerptLength = 200;
        if (text.Length <= excerptLength) return text;
        var length = char.IsHighSurrogate(text[excerptLength - 1]) ? excerptLength - 1 : excerptLength;
        return text[..length].TrimEnd() + "…";
    }

    private static void ScheduleCheck(ActivityDelivery delivery)
    {
        delivery.Checks++;
        delivery.State = delivery.Checks >= 10 ? DeliveryState.Failed : DeliveryState.Processing;
        if (delivery.State == DeliveryState.Failed)
            delivery.FailureReason = "Strava did not confirm the upload. Check its status again.";
        delivery.DueAtUtc = DateTimeOffset.UtcNow.AddSeconds(Math.Min(60, Math.Pow(2, delivery.Checks)));
    }

    internal static bool RequestFailed(Exception exception, CancellationToken ct) =>
        exception is HttpRequestException or JsonException or NotSupportedException ||
        exception is OperationCanceledException && !ct.IsCancellationRequested;
}
