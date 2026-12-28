using System.Globalization;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using CoreGrind.Core.Activities;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace CoreGrind.Api.Integrations;

internal static class IntegrationEndpoints
{
    private const string Settings = "/settings/integrations";
    private const string Cookie = "CoreGrind.StravaState";
    private const string CallbackPath = "/api/v1/account/integrations/strava/callback";

    public static void MapIntegrationEndpoints(this WebApplication app)
    {
        var group = app.MapGroup("/api/v1/account/integrations/strava")
            .RequireAuthorization().WithTags("Integrations");
        group.AddEndpointFilter(CheckAccount);
        group.MapGet("/", async (HttpContext http, StravaOptions options, StravaConnection connections, CancellationToken ct) =>
            Results.Ok(new { available = options.Configured, connected = options.Configured && await connections.Find(Owner(http), ct) is not null }));
        group.MapPost("/connect", Connect);
        group.MapGet("/callback", Callback);
        group.MapPost("/disconnect", Disconnect);

        var hook = app.MapGroup("/api/v1/account/integrations/strava/events/{secret}")
            .AllowAnonymous().WithTags("Integrations");
        hook.MapGet("", VerifyWebhook);
        hook.MapPost("", Webhook);
    }

    public static void MapDeliveryEndpoints(this RouteGroupBuilder group)
    {
        group.MapGet("/{id:guid}/deliveries", Status);
        group.MapPost("/{id:guid}/deliveries/strava", Send);
    }

    private static async ValueTask<object?> CheckAccount(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var http = context.HttpContext;
        if (HttpMethods.IsPost(http.Request.Method))
        {
            if (http.Request.Headers["X-CoreGrind-Owner"] != Owner(http))
                return Results.Problem(statusCode: 409, title: "The signed-in account changed. Refresh and try again.");
            try { await http.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(http); }
            catch (AntiforgeryValidationException)
            {
                return Results.Problem(statusCode: 400, title: "Security check failed. Refresh and try again.");
            }
        }
        else if (http.Request.Headers.TryGetValue("X-CoreGrind-Owner", out var owner) && owner != Owner(http))
        {
            return Results.Problem(statusCode: 409, title: "The signed-in account changed. Refresh and try again.");
        }
        return await next(context);
    }

    private static IResult Connect(HttpContext http, StravaOptions options, StravaClient strava,
        IDataProtectionProvider protection)
    {
        if (!options.Configured) return Unavailable();
        var nonce = WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        var state = StateProtector(protection, Owner(http)).Protect(nonce, TimeSpan.FromMinutes(10));
        http.Response.Cookies.Append(Cookie, nonce, StateCookie(http));
        return Results.Ok(new { authorizeUrl = strava.AuthorizeUrl(state) });
    }

    private static async Task<IResult> Callback(HttpContext http, StravaOptions options, StravaClient strava,
        StravaConnection connections, IDataProtectionProvider protection, AccountDbContext db, CancellationToken ct)
    {
        http.Response.Headers["Referrer-Policy"] = "no-referrer";
        http.Request.Cookies.TryGetValue(Cookie, out var nonce);
        http.Response.Cookies.Delete(Cookie, StateCookie(http));
        var owner = Owner(http);
        var state = http.Request.Query["state"].ToString();
        if (!options.Configured || nonce is null || state.Length is 0 or > 2048) return Outcome("expired");
        try
        {
            if (!Matches(nonce, StateProtector(protection, owner).Unprotect(state))) return Outcome("expired");
        }
        catch (CryptographicException) { return Outcome("expired"); }

        var code = http.Request.Query["code"].ToString();
        if (code.Length is 0 or > 1024) return Outcome("cancelled");
        var scope = http.Request.Query["scope"].ToString();
        if (scope.Length != 0 && !StravaClient.CanWrite(scope)) return Outcome("permission");

        await using var transaction = await IntegrationLock.Acquire(db, owner, StravaClient.Destination, ct);
        StravaToken? token;
        try { token = await strava.Exchange(code, ct); }
        catch (Exception exception) when (StravaDestination.RequestFailed(exception, ct)) { return Outcome("failed"); }
        if (token is not { Valid: true, Athlete.Id: > 0 }) return Outcome("failed");
        if (!StravaClient.CanWrite(token.Scope ?? scope)) return Outcome("permission");

        var accountId = token.Athlete.Id.ToString(CultureInfo.InvariantCulture);
        var connection = await connections.Find(owner, ct);
        if (connection is not null && connection.AccountId != accountId) return Outcome("disconnectFirst");
        if (connection is null)
        {
            connection = new IntegrationConnection { UserId = owner, Destination = StravaClient.Destination, AccountId = accountId };
            db.IntegrationConnections.Add(connection);
        }
        connection.ConnectedAtUtc = DateTimeOffset.UtcNow;
        connections.SetTokens(connection, token);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException exception) when (exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            return Outcome("inUse");
        }
        await transaction.CommitAsync(ct);
        return Outcome("connected");
    }

    private static async Task<IResult> Disconnect(HttpContext http, StravaOptions options, StravaConnection connections,
        AccountDbContext db, CancellationToken ct)
    {
        if (!options.Configured) return Unavailable();
        var owner = Owner(http);
        await using var transaction = await IntegrationLock.Acquire(db, owner, StravaClient.Destination, ct);
        var connection = await connections.Find(owner, ct);
        if (connection is null) return Results.NoContent();
        try { await connections.Disconnect(connection, ct); }
        catch (Exception exception) when (StravaDestination.RequestFailed(exception, ct))
        {
            return Results.Problem(statusCode: 502, title: "Strava could not disconnect right now. Try again.");
        }
        await ClearConnectionData(db, connection, ct);
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return Results.NoContent();
    }

    private static async Task<IResult> Status(Guid id, HttpContext http, AccountDbContext db, StravaOptions options,
        CancellationToken ct)
    {
        var owner = Owner(http);
        if (!await db.Activities.AnyAsync(a => a.Id == id && a.UserId == owner, ct))
            return Results.NotFound();
        var deliveries = await db.ActivityDeliveries.AsNoTracking().Where(d => d.UserId == owner && d.ActivityId == id)
            .ToDictionaryAsync(d => d.Destination, ct);
        var accountId = options.Configured ? await db.IntegrationConnections.Where(c => c.UserId == owner && c.Destination == StravaClient.Destination)
            .Select(c => c.AccountId).SingleOrDefaultAsync(ct) : null;
        deliveries.TryGetValue(StravaClient.Destination, out var delivery);
        return Results.Ok(new
        {
            destinations = options.Configured || delivery is not null
                ? new[] { DescribeStrava(options.Configured, accountId, delivery) }
                : []
        });
    }

    /// <summary>The delivery state as the API reports it; "notSent" when the ride was never sent.</summary>
    internal static string WireState(DeliveryState? state) => state switch
    {
        DeliveryState.Queued => "queued",
        DeliveryState.Submitting => "submitting",
        DeliveryState.Processing => "processing",
        DeliveryState.Sent => "sent",
        DeliveryState.Failed => "failed",
        DeliveryState.NeedsConnection => "needsConnection",
        DeliveryState.Unconfirmed => "unconfirmed",
        _ => "notSent"
    };

    private static object DescribeStrava(bool available, string? accountId, ActivityDelivery? delivery)
    {
        var state = WireState(delivery?.State);
        var connection = accountId is null ? "disconnected" :
            delivery is not null && delivery.DestinationAccountId.Length != 0 && delivery.DestinationAccountId != accountId ? "differentAccount" : "connected";
        return new
        {
            destination = StravaClient.Destination, available, state, connection,
            activityUrl = delivery?.ProviderIdsExpireAtUtc > DateTimeOffset.UtcNow && connection == "connected" && delivery.RemoteActivityId is { } id ? $"https://www.strava.com/activities/{id}" : null,
            checkingExistingUpload = delivery?.UploadId is not null,
            failureReason = delivery?.State == DeliveryState.Failed ? delivery.FailureReason : null
        };
    }

    private static async Task<IResult> Send(Guid id, HttpContext http, AccountDbContext db, StravaOptions options,
        StravaConnection connections, CancellationToken ct)
    {
        if (!options.Configured) return Unavailable();
        var owner = Owner(http);
        if (!await db.Activities.AnyAsync(a => a.Id == id && a.UserId == owner, ct))
            return Results.NotFound();

        await using var transaction = await IntegrationLock.Acquire(db, owner, StravaClient.Destination, ct);
        var delivery = await db.ActivityDeliveries.FindAsync([owner, id, StravaClient.Destination], ct);
        if (delivery?.State is DeliveryState.Sent or DeliveryState.Queued or DeliveryState.Submitting or DeliveryState.Processing)
            return Results.Accepted();
        if (delivery?.State == DeliveryState.Unconfirmed)
            return Results.Problem(statusCode: 409, title: "Check Strava for this ride before uploading another copy.");
        var connection = await connections.Find(owner, ct);
        if (connection is null || (delivery is not null && delivery.DestinationAccountId.Length != 0 && delivery.DestinationAccountId != connection.AccountId))
            return Results.Problem(statusCode: 409, title: "Connect the original Strava account to send this activity.");
        if (delivery is null)
        {
            delivery = new ActivityDelivery
            {
                UserId = owner, ActivityId = id, Destination = StravaClient.Destination, DestinationAccountId = connection.AccountId
            };
            db.ActivityDeliveries.Add(delivery);
        }
        delivery.DestinationAccountId = connection.AccountId;
        delivery.State = delivery.UploadId is null ? DeliveryState.Queued : DeliveryState.Processing;
        delivery.DueAtUtc = DateTimeOffset.UtcNow;
        delivery.Checks = 0;
        delivery.FailureReason = null;
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return Results.Accepted();
    }

    private static IResult VerifyWebhook(string secret, HttpContext http, StravaOptions options)
    {
        var query = http.Request.Query;
        var challenge = query["hub.challenge"].ToString();
        return ValidWebhook(secret, options) && query["hub.mode"] == "subscribe" &&
            Matches(query["hub.verify_token"].ToString(), secret) && challenge.Length is > 0 and <= 256
            ? Results.Ok(new Dictionary<string, string> { ["hub.challenge"] = challenge })
            : Results.NotFound();
    }

    private static async Task<IResult> Webhook(string secret, StravaEvent message, StravaOptions options, AccountDbContext db,
        StravaConnection connections, CancellationToken ct)
    {
        if (!ValidWebhook(secret, options)) return Results.NotFound();
        if (message is not { ObjectType: "athlete", AspectType: "update", OwnerId: > 0, EventTime: > 0 } ||
            message.Updates?.GetValueOrDefault("authorized") != "false")
            return Results.Ok();
        var account = message.OwnerId.ToString(CultureInfo.InvariantCulture);
        var owner = await db.IntegrationConnections.AsNoTracking()
            .Where(c => c.Destination == StravaClient.Destination && c.AccountId == account)
            .Select(c => c.UserId).SingleOrDefaultAsync(ct);
        if (owner is null) return Results.Ok();
        await using var transaction = await IntegrationLock.Acquire(db, owner, StravaClient.Destination, ct);
        var connection = await connections.Find(owner, ct);
        if (connection is not null && connection.AccountId == account &&
            message.EventTime >= connection.ConnectedAtUtc.ToUnixTimeSeconds())
        {
            await ClearConnectionData(db, connection, ct);
            db.IntegrationConnections.Remove(connection);
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
        }
        return Results.Ok();
    }

    internal static Task<int> ClearConnectionData(AccountDbContext db, IntegrationConnection connection, CancellationToken ct, Guid? exceptActivityId = null) =>
        db.ActivityDeliveries.Where(d => d.UserId == connection.UserId && d.Destination == connection.Destination &&
            d.DestinationAccountId == connection.AccountId && (exceptActivityId == null || d.ActivityId != exceptActivityId))
            .ExecuteUpdateAsync(set => set
                .SetProperty(d => d.State, d => d.State == DeliveryState.Sent ? DeliveryState.Sent :
                    d.UploadId != null || d.State == DeliveryState.Submitting || d.State == DeliveryState.Unconfirmed
                        ? DeliveryState.Unconfirmed : DeliveryState.NeedsConnection)
                .SetProperty(d => d.DestinationAccountId, "")
                .SetProperty(d => d.UploadId, (string?)null)
                .SetProperty(d => d.RemoteActivityId, (string?)null)
                .SetProperty(d => d.ProviderIdsExpireAtUtc, (DateTimeOffset?)null), ct);

    private static string Owner(HttpContext http) => http.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
    private static ITimeLimitedDataProtector StateProtector(IDataProtectionProvider provider, string owner) =>
        provider.CreateProtector("CoreGrind.Strava.State.v1", owner).ToTimeLimitedDataProtector();
    private static CookieOptions StateCookie(HttpContext http) => new()
    {
        HttpOnly = true, Secure = http.Request.IsHttps, SameSite = SameSiteMode.Lax,
        Path = CallbackPath, MaxAge = TimeSpan.FromMinutes(10), IsEssential = true
    };
    private static bool ValidWebhook(string secret, StravaOptions options) =>
        options.Configured && options.WebhookSecret is { Length: >= 32 } configured && Matches(secret, configured);
    private static bool Matches(string first, string second) =>
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(first), Encoding.UTF8.GetBytes(second));
    private static IResult Outcome(string outcome) => Results.LocalRedirect($"{Settings}?strava={outcome}");
    private static IResult Unavailable() => Results.Problem(statusCode: 503, title: "Strava is not configured on this server.");

    private sealed record StravaEvent(
        [property: System.Text.Json.Serialization.JsonPropertyName("object_type")] string? ObjectType,
        [property: System.Text.Json.Serialization.JsonPropertyName("aspect_type")] string? AspectType,
        [property: System.Text.Json.Serialization.JsonPropertyName("owner_id")] long OwnerId,
        [property: System.Text.Json.Serialization.JsonPropertyName("event_time")] long EventTime,
        Dictionary<string, string>? Updates);
}
