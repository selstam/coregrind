using System.Security.Claims;
using CoreGrind.Core.Profiles;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Social;

internal static class FriendEndpoints
{
    internal static void MapFriendEndpoints(this RouteGroupBuilder accounts)
    {
        var social = accounts.MapGroup("/social").RequireAuthorization().WithTags("Social");
        social.MapGet("/people/{id}/avatar/{version:guid}", Avatar);
        var friends = social.MapGroup("");
        friends.AddEndpointFilter((context, next) =>
        {
            var http = context.HttpContext;
            if (http.Request.Headers["X-CoreGrind-Owner"] == Owner(http))
                return next(context);
            return ValueTask.FromResult<object?>(Results.StatusCode(403));
        });
        friends.MapGet("/people", Search).RequireRateLimiting("friend-search");
        friends.MapGet("/friends", Friends);
        friends.MapDelete("/friends/{id:guid}", Remove).RequireRateLimiting("friend-requests");
        friends.MapGet("/requests/count", Count);
        friends.MapPost("/requests/{id}", Send).RequireRateLimiting("friend-requests");
        friends.MapDelete("/requests/{id:guid}", Cancel).RequireRateLimiting("friend-requests");
        friends.MapPost("/requests/{id:guid}/accept", Accept).RequireRateLimiting("friend-requests");
        friends.MapPost("/requests/{id:guid}/decline", Decline).RequireRateLimiting("friend-requests");
    }

    private static async Task<IResult> Search(string? q, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var owner = Owner(context);
        var term = q?.Trim() ?? "";
        if (term.Length < 2) return Results.Ok(Array.Empty<Person>());
        if (term.Length > 80 || term.Any(char.IsControl))
            return Results.Problem(statusCode: 400, title: "Enter a name of up to 80 characters.");
        var pattern = "%" + term.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%";
        var riders = from rider in Discoverable(db)
                     where rider.UserId != owner
                     select rider;
        var rows = await People(db, owner, riders)
            .Where(person => EF.Functions.ILike(person.DisplayName, pattern, "\\"))
            .OrderBy(person => person.DisplayName).ThenBy(person => person.Id).Take(25).ToArrayAsync(ct);
        return Results.Ok(rows);
    }

    private static async Task<IResult> Friends(HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var owner = Owner(context);
        var connections = Connections(db, owner);
        var rows = await People(db, owner, db.RiderProfiles.Where(rider =>
                connections.Any(connection => connection.OtherId == rider.UserId)))
            .OrderBy(person => person.DisplayName).ThenBy(person => person.Id).ToArrayAsync(ct);
        return Results.Ok(new
        {
            incoming = rows.Where(person => person.Relationship == "incoming"),
            outgoing = rows.Where(person => person.Relationship == "outgoing"),
            friends = rows.Where(person => person.Relationship == "friends"),
        });
    }

    private static async Task<IResult> Count(HttpContext context, AccountDbContext db, CancellationToken ct) =>
        Results.Ok(new { count = await Pending(db, Owner(context), outgoing: false).CountAsync(ct) });

    private static async Task<IResult> Send(string id, HttpContext context, AccountDbContext db,
        FriendRequestMailer mailer, CancellationToken ct)
    {
        var sender = Owner(context);
        if (sender == id || id.Length > 450) return Results.NotFound();
        var senderFirst = string.CompareOrdinal(sender, id) < 0;
        var first = senderFirst ? sender : id;
        var second = senderFirst ? id : sender;
        var requestId = Guid.NewGuid();
        var inserted = await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO friend_requests (id, first_user_id, second_user_id, requested_by_first, accepted)
            SELECT {requestId}, {first}, {second}, {senderFirst}, false
            WHERE EXISTS (SELECT 1 FROM rider_profiles WHERE user_id = {sender} AND completed_at_utc IS NOT NULL)
              AND EXISTS (SELECT 1 FROM rider_profiles WHERE user_id = {id} AND completed_at_utc IS NOT NULL
                          AND account_visibility IN ({ProfileRules.PublicVisibility}, {ProfileRules.FriendsVisibility}))
            ON CONFLICT (first_user_id, second_user_id) DO NOTHING
            """, ct);
        if (inserted > 0)
        {
            mailer.TryQueue(sender, id, requestId);
            return Results.NoContent();
        }
        var existing = await Discoverable(db).AnyAsync(rider => rider.UserId == id &&
            db.FriendRequests.Any(request => request.FirstUserId == first && request.SecondUserId == second), ct);
        return existing ? Results.NoContent() : Results.NotFound();
    }

    private static async Task<IResult> Accept(Guid id, HttpContext context, AccountDbContext db, LiveRideStore rides,
        CancellationToken ct)
    {
        var owner = Owner(context);
        await rides.VisibilityGate.WaitAsync(ct);
        try
        {
            var incoming = Pending(db, owner, outgoing: false).Where(request => request.Id == id);
            var sender = await incoming.Select(request => request.RequestedByFirst ? request.FirstUserId : request.SecondUserId)
                .SingleOrDefaultAsync(ct);
            if (sender is not null && await incoming.ExecuteUpdateAsync(
                setters => setters.SetProperty(request => request.Accepted, true), CancellationToken.None) > 0)
            {
                rides.ChangeFriendship(owner, sender, true);
                return Results.NoContent();
            }
            var alreadyAccepted = await Connections(db, owner).AnyAsync(connection =>
                connection.Id == id && !connection.Outgoing && connection.Accepted, ct);
            return alreadyAccepted ? Results.NoContent() : Results.NotFound();
        }
        finally { rides.VisibilityGate.Release(); }
    }

    private static async Task<IResult> Decline(Guid id, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var removed = await Pending(db, Owner(context), outgoing: false).Where(request => request.Id == id).ExecuteDeleteAsync(ct);
        return removed > 0 ? Results.NoContent() : Results.NotFound();
    }

    private static async Task<IResult> Cancel(Guid id, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var removed = await Pending(db, Owner(context), outgoing: true).Where(request => request.Id == id).ExecuteDeleteAsync(ct);
        return removed > 0 ? Results.NoContent() : Results.Problem(statusCode: 404, title: "This sent request is no longer available.");
    }

    private static async Task<IResult> Remove(Guid id, HttpContext context, AccountDbContext db, LiveRideStore rides,
        IHubContext<LiveRideHub> hub, ILogger<LiveRideHub> logger, CancellationToken ct)
    {
        var owner = Owner(context);
        await rides.VisibilityGate.WaitAsync(ct);
        try
        {
            var friendship = db.FriendRequests.Where(request => request.Id == id && request.Accepted &&
                (request.FirstUserId == owner || request.SecondUserId == owner));
            var other = await friendship.Select(request => request.FirstUserId == owner ? request.SecondUserId : request.FirstUserId)
                .SingleOrDefaultAsync(ct);
            if (other is null || await friendship.ExecuteDeleteAsync(CancellationToken.None) == 0) return Results.NotFound();
            var withdrawn = rides.ChangeFriendship(owner, other, false);
            try { await LiveRideHub.NotifyWithdrawals(hub, withdrawn); }
            catch (Exception exception) { logger.LogWarning(exception, "Live friendship withdrawal notification failed."); }
            return Results.NoContent();
        }
        finally { rides.VisibilityGate.Release(); }
    }

    private static async Task<IResult> Avatar(string id, Guid version, HttpContext context, AccountDbContext db,
        CancellationToken ct)
    {
        var owner = Owner(context);
        var connections = Connections(db, owner).Where(connection => connection.Accepted || !connection.Outgoing);
        var image = await (from avatar in db.ProfileAvatars
                           where avatar.UserId == id && avatar.Version == version &&
                               (Discoverable(db).Any(rider => rider.UserId == id) ||
                                connections.Any(connection => connection.OtherId == id))
                           select avatar.Image).SingleOrDefaultAsync(ct);
        if (image is null) return Results.NotFound();
        context.Response.Headers.XContentTypeOptions = "nosniff";
        return Results.Bytes(image, "image/png");
    }

    private static IQueryable<Person> People(AccountDbContext db, string owner, IQueryable<RiderProfile> riders) =>
        from rider in riders
        join avatar in db.ProfileAvatars on rider.UserId equals avatar.UserId into avatars
        from avatar in avatars.DefaultIfEmpty()
        join connection in Connections(db, owner) on rider.UserId equals connection.OtherId into connections
        from connection in connections.DefaultIfEmpty()
        select new Person
        {
            Id = rider.UserId,
            DisplayName = rider.Values.DisplayName == "" ? rider.Values.FirstName + " " + rider.Values.LastName : rider.Values.DisplayName,
            AvatarVersion = rider.Values.AccountVisibility == ProfileRules.PrivateVisibility &&
                connection.Id != null && !connection.Accepted && connection.Outgoing ? null : (Guid?)avatar.Version,
            Relationship = connection.Id == null ? "none" : connection.Accepted ? "friends" : connection.Outgoing ? "outgoing" : "incoming",
            RequestId = connection.Id,
        };

    private static IQueryable<RiderProfile> Discoverable(AccountDbContext db) =>
        db.RiderProfiles.Where(rider => rider.CompletedAtUtc != null &&
            (rider.Values.AccountVisibility == ProfileRules.PublicVisibility ||
             rider.Values.AccountVisibility == ProfileRules.FriendsVisibility));

    private static IQueryable<FriendRequest> Pending(AccountDbContext db, string owner, bool outgoing) =>
        db.FriendRequests.Where(request => !request.Accepted &&
            (request.FirstUserId == owner && request.RequestedByFirst == outgoing ||
             request.SecondUserId == owner && request.RequestedByFirst != outgoing));

    private static IQueryable<Connection> Connections(AccountDbContext db, string owner) =>
        db.FriendRequests.Where(request => request.FirstUserId == owner || request.SecondUserId == owner)
            .Select(request => new Connection
            {
                Id = request.Id,
                OtherId = request.FirstUserId == owner ? request.SecondUserId : request.FirstUserId,
                Outgoing = (request.FirstUserId == owner) == request.RequestedByFirst,
                Accepted = request.Accepted,
            });

    internal static IQueryable<string> AcceptedFriendIds(AccountDbContext db, string owner) =>
        Connections(db, owner).Where(connection => connection.Accepted).Select(connection => connection.OtherId);

    private static string Owner(HttpContext context) => context.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
    private sealed class Connection
    {
        public Guid? Id { get; init; }
        public required string OtherId { get; init; }
        public bool Outgoing { get; init; }
        public bool Accepted { get; init; }
    }

    private sealed class Person
    {
        public required string Id { get; init; }
        public required string DisplayName { get; init; }
        public Guid? AvatarVersion { get; init; }
        public required string Relationship { get; init; }
        public Guid? RequestId { get; init; }
    }
}
