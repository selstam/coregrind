using System.Globalization;
using System.Security.Claims;
using CoreGrind.Api.Accounts;
using CoreGrind.Core.Profiles;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Social;

internal static class SocialEndpoints
{
    internal const string Path = "/api/v1/social";
    internal const string HubPath = Path + "/live";

    internal static void MapSocialEndpoints(this WebApplication app)
    {
        app.MapHub<LiveRideHub>(HubPath, options => options.CloseOnAuthenticationExpiration = true)
            .RequireAuthorization();
        app.MapPost(Path + "/rides/{id:guid}", Publish)
            .RequireAuthorization().RequireRateLimiting("live-publishing").WithTags("Social");
        app.MapGet(Path + "/rides/{id:guid}/avatar/{version:guid}", GetAvatar)
            .RequireAuthorization().WithTags("Social");
        app.MapGet(Path + "/dashboard", Dashboard).RequireAuthorization().WithTags("Social");
        app.MapRecentRideEndpoints();
    }

    private static async Task<IResult> Dashboard(HttpContext context, AccountDbContext db,
        LiveRideStore store, TimeProvider time, CancellationToken cancellation)
    {
        var viewer = context.User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (viewer is null ||
            context.Request.Headers.TryGetValue("X-CoreGrind-Owner", out var owner) && owner != viewer)
            return Results.StatusCode(403);

        context.Response.Headers.CacheControl = "no-store";
        var cutoff = time.GetUtcNow().AddMinutes(-15);
        var onlineCount = await db.AccountActivity.CountAsync(row => row.LastActiveAtUtc >= cutoff, cancellation);
        var recentRides = await RecentRideEndpoints.ListForFriends(db, viewer, cancellation);
        var friends = await FriendEndpoints.AcceptedFriendIds(db, viewer).ToArrayAsync(cancellation);
        var liveRides = store.List(viewer, friends.ToHashSet(StringComparer.Ordinal)).Rides;
        return Results.Ok(new { onlineCount, liveRides, recentRides });
    }

    private static async Task<IResult> Publish(Guid id, RideUpdate update, HttpContext context,
        IAntiforgery antiforgery, AccountDbContext db, LiveRideStore store, RideCheers cheers, CancellationToken cancellation)
    {
        try { await antiforgery.ValidateRequestAsync(context); }
        catch (AntiforgeryValidationException) { return Results.BadRequest(); }
        var owner = context.User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (owner is null || context.Request.Headers["X-CoreGrind-Owner"] != owner)
            return Results.StatusCode(403);

        await store.VisibilityGate.WaitAsync(cancellation);
        try { return await PublishVisible(id, update, context, db, store, cheers, owner, cancellation); }
        finally { store.VisibilityGate.Release(); }
    }

    private static async Task<IResult> PublishVisible(Guid id, RideUpdate update, HttpContext context,
        AccountDbContext db, LiveRideStore store, RideCheers cheers, string owner, CancellationToken cancellation)
    {
        var profiles = db.RiderProfiles.AsNoTracking().Where(rider => rider.UserId == owner);
        var riderName = "CoreGrind rider";
        Guid? avatarVersion = null;
        HashSet<string>? friends = null;
        if (update.Plan is not null)
        {
            var profile = await (
                from rider in profiles
                join avatar in db.ProfileAvatars on rider.UserId equals avatar.UserId into avatars
                from avatar in avatars.DefaultIfEmpty()
                select new { rider.Values.DisplayName, rider.Values.FirstName, rider.Values.LastName,
                    rider.Values.AccountVisibility, AvatarVersion = (Guid?)avatar.Version }).SingleOrDefaultAsync(cancellation);
            if (profile is not null && profile.AccountVisibility is not (ProfileRules.PublicVisibility or ProfileRules.FriendsVisibility))
                return Results.NoContent();
            if (profile?.AccountVisibility == ProfileRules.FriendsVisibility)
                friends = (await db.FriendRequests.AsNoTracking()
                    .Where(request => request.Accepted && (request.FirstUserId == owner || request.SecondUserId == owner))
                    .Select(request => request.FirstUserId == owner ? request.SecondUserId : request.FirstUserId)
                    .ToArrayAsync(cancellation)).ToHashSet(StringComparer.Ordinal);
            avatarVersion = profile?.AvatarVersion;
            if (!string.IsNullOrWhiteSpace(profile?.DisplayName))
                riderName = profile.DisplayName.Trim();
            else if (profile is not null)
            {
                var fullName = $"{profile.FirstName} {profile.LastName}".Trim();
                if (fullName.Length > 0) riderName = fullName;
            }
        }
        else if (await profiles.AnyAsync(rider => rider.Values.AccountVisibility != ProfileRules.PublicVisibility &&
            rider.Values.AccountVisibility != ProfileRules.FriendsVisibility, cancellation))
            return Results.NoContent();
        var status = await cheers.Publish(db, id, owner, riderName, update, avatarVersion, cancellation, friends);
        if (status == StatusCodes.Status204NoContent && update.State != "finished" &&
            store.WatcherCount(id, owner) is int count)
            context.Response.Headers["X-CoreGrind-Watcher-Count"] = count.ToString(CultureInfo.InvariantCulture);
        if (status == StatusCodes.Status204NoContent && store.RiderCheerCount(id, owner) is int total)
            context.Response.Headers["X-CoreGrind-Cheer-Count"] = total.ToString(CultureInfo.InvariantCulture);
        return Results.StatusCode(status);
    }

    private static async Task<IResult> GetAvatar(Guid id, Guid version, HttpContext context,
        AccountDbContext db, LiveRideStore store, CancellationToken cancellation)
    {
        await store.VisibilityGate.WaitAsync(cancellation);
        try
        {
            var owner = store.ListedAvatarOwner(id, version, context.User.FindFirstValue(ClaimTypes.NameIdentifier));
            if (owner is null) return Results.NotFound();
            var image = await db.ProfileAvatars.AsNoTracking().Where(avatar => avatar.UserId == owner && avatar.Version == version)
                .Select(avatar => avatar.Image).SingleOrDefaultAsync(cancellation);
            if (image is null) return Results.NotFound();
            context.Response.Headers.XContentTypeOptions = "nosniff";
            return Results.Bytes(image, "image/png");
        }
        finally { store.VisibilityGate.Release(); }
    }
}

internal sealed class LiveRideHub(LiveRideStore store, RideCheers cheers, AccountDbContext db,
    IServiceScopeFactory scopes, ILogger<LiveRideHub> logger) : Hub
{
    private const string WatchedRide = "watching";
    private const string RiderSubscription = "riding";
    private static string RiderGroup(Guid id, string owner) => $"rider-cheers:{id:D}:{owner}";
    private sealed record WatchSubscription(Guid Id, Guid Channel);

    internal static Task NotifyWithdrawals(IHubContext<LiveRideHub> hub, IReadOnlyList<WatchWithdrawal> withdrawn) =>
        Task.WhenAll(withdrawn.Select(ride => hub.Clients.Clients(ride.Connections).SendAsync("RideUnavailable", ride.Id)));

    public override Task OnConnectedAsync()
    {
        _ = CheckSession(Context, scopes);
        return base.OnConnectedAsync();
    }

    private static async Task CheckSession(HubCallerContext connection, IServiceScopeFactory scopes)
    {
        // Cookie expiry closes the transport. Recheck for browser and account revocations.
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        try
        {
            while (await timer.WaitForNextTickAsync(connection.ConnectionAborted))
            {
                await using var scope = scopes.CreateAsyncScope();
                var sessions = scope.ServiceProvider.GetRequiredService<BrowserSessions>();
                if (await sessions.IsValidAsync(connection.User, connection.ConnectionAborted)) continue;
                connection.Abort();
                return;
            }
        }
        catch (OperationCanceledException) when (connection.ConnectionAborted.IsCancellationRequested)
        {
        }
        catch
        {
            connection.Abort();
        }
    }

    public async Task<LiveRideList> Subscribe()
    {
        await store.VisibilityGate.WaitAsync(Context.ConnectionAborted);
        try
        {
            Context.ConnectionAborted.ThrowIfCancellationRequested();
            return store.Subscribe(Context.ConnectionId, Context.UserIdentifier!);
        }
        finally { store.VisibilityGate.Release(); }
    }

    public async Task<LiveRideSnapshot?> Watch(Guid? id)
    {
        await store.VisibilityGate.WaitAsync(Context.ConnectionAborted);
        try { return await ChangeWatch(id); }
        finally { store.VisibilityGate.Release(); }
    }

    private async Task<LiveRideSnapshot?> ChangeWatch(Guid? id)
    {
        if (Context.Items.Remove(WatchedRide, out var previous) && previous is WatchSubscription old)
            store.RemoveWatcher(old.Id, Context.ConnectionId);
        if (id is null) return null;
        var viewer = Context.UserIdentifier;
        var snapshot = store.Watch(id.Value, viewer);
        if (snapshot is null || snapshot.Ended || store.WatchChannel(id.Value) is not Guid channel)
            return snapshot;
        Context.Items[WatchedRide] = new WatchSubscription(id.Value, channel);
        if (viewer is not null)
            store.AddWatcher(id.Value, Context.ConnectionId, viewer, Context.ConnectionAborted);
        if (snapshot?.CanCheer == true && viewer is not null)
        {
            var remaining = await cheers.Remaining(db, id.Value, Context.ConnectionId, viewer, Context.ConnectionAborted);
            snapshot = store.Watch(id.Value, viewer);
            if (snapshot is not null) snapshot = snapshot with { CooldownMilliseconds = remaining };
        }
        return snapshot;
    }

    public async Task<int?> SubscribeRider(Guid id)
    {
        if (Context.UserIdentifier is not { } owner) return null;
        if (Context.Items.Remove(RiderSubscription, out var previous) && previous is Guid previousId)
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, RiderGroup(previousId, owner), Context.ConnectionAborted);
        if (store.RiderCheerCount(id, owner) is null) return null;
        await Groups.AddToGroupAsync(Context.ConnectionId, RiderGroup(id, owner), Context.ConnectionAborted);
        Context.Items[RiderSubscription] = id;
        return store.RiderCheerCount(id, owner);
    }

    public async Task<RideCheerResult> Cheer(Guid id, Guid requestId)
    {
        await store.VisibilityGate.WaitAsync(Context.ConnectionAborted);
        try { return await CheerVisible(id, requestId); }
        finally { store.VisibilityGate.Release(); }
    }

    private async Task<RideCheerResult> CheerVisible(Guid id, Guid requestId)
    {
        if (Context.UserIdentifier is not { } viewer ||
            !Context.Items.TryGetValue(WatchedRide, out var watched) ||
            watched is not WatchSubscription watching || watching.Id != id || store.WatchChannel(id) != watching.Channel ||
            store.CheerableRide(id, Context.ConnectionId, viewer) is not { } ride)
            return new("unavailable");
        var result = await cheers.Send(db, id, requestId, Context.ConnectionId, viewer, Context.ConnectionAborted);
        if (result is { Status: "accepted", Total: int total })
        {
            try
            {
                var update = new RideCheerUpdate(id, total);
                await Task.WhenAll(
                    Clients.Clients(store.WatchConnections(id)).SendAsync("CheerChanged", update),
                    Clients.Group(RiderGroup(id, ride.Owner)).SendAsync("CheerChanged", update),
                    Clients.User(viewer).SendAsync("CheerCooldown", new RideCheerCooldown(id, result.CooldownMilliseconds)));
            }
            catch (Exception exception)
            {
                logger.LogWarning(exception, "Live cheer delivery failed.");
            }
        }
        return result;
    }

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        store.Unsubscribe(Context.ConnectionId);
        if (Context.Items.TryGetValue(WatchedRide, out var watched) && watched is WatchSubscription watching)
            store.RemoveWatcher(watching.Id, Context.ConnectionId);
        return base.OnDisconnectedAsync(exception);
    }
}

internal sealed class LiveRideBroadcast(
    LiveRideStore store, IHubContext<LiveRideHub> hub, ILogger<LiveRideBroadcast> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            await store.VisibilityGate.WaitAsync(stoppingToken);
            try
            {
                var (lists, batches) = store.Drain();
                var sends = new List<Task>();
                foreach (var delivery in batches)
                    if (delivery.Connections.Length > 0)
                        sends.Add(hub.Clients.Clients(delivery.Connections).SendAsync("RideChanged", delivery.Batch, stoppingToken));
                foreach (var delivery in lists)
                    sends.Add(hub.Clients.Clients(delivery.Connections).SendAsync("ListChanged", delivery.List, stoppingToken));
                await Task.WhenAll(sends);
            }
            catch (Exception exception) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning(exception, "Live ride delivery failed.");
            }
            finally { store.VisibilityGate.Release(); }
        }
    }
}
