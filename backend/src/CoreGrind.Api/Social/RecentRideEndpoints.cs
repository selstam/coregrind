using System.Security.Claims;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Profiles;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Social;

internal static class RecentRideEndpoints
{
    internal static void MapRecentRideEndpoints(this WebApplication app)
    {
        var recent = app.MapGroup(SocialEndpoints.Path + "/recent").RequireAuthorization().WithTags("Social");
        recent.AddEndpointFilter((context, next) =>
        {
            var http = context.HttpContext;
            if (http.Request.Headers.TryGetValue("X-CoreGrind-Owner", out var owner) && owner != Viewer(http))
                return ValueTask.FromResult<object?>(Results.StatusCode(403));
            return next(context);
        });
        recent.MapGet("", List);
        recent.MapGet("/{riderId}/{id:guid}", Detail);
        recent.MapGet("/{riderId}/{id:guid}/graph", Graph);
        recent.MapGet("/{riderId}/{id:guid}/avatar/{version:guid}", Avatar);
    }

    private static async Task<IResult> List(HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var viewer = Viewer(context);
        var rows = await Summaries(db, Visible(db, viewer).Where(ride => ride.UserId != viewer))
            .OrderByDescending(ride => ride.EndedAtUtc).ThenBy(ride => ride.RiderId).ThenBy(ride => ride.Id)
            .Take(10).ToArrayAsync(ct);
        return Results.Ok(rows);
    }

    internal static Task<RecentRide[]> ListForFriends(AccountDbContext db, string viewer, CancellationToken ct)
    {
        var friends = FriendEndpoints.AcceptedFriendIds(db, viewer);
        return Summaries(db, Visible(db, viewer).Where(ride => friends.Contains(ride.UserId)))
            .OrderByDescending(ride => ride.EndedAtUtc).ThenBy(ride => ride.RiderId).ThenBy(ride => ride.Id)
            .Take(3).ToArrayAsync(ct);
    }

    private static async Task<IResult> Detail(string riderId, Guid id, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var ride = await Summaries(db, Visible(db, Viewer(context)).Where(r => r.UserId == riderId && r.Id == id))
            .SingleOrDefaultAsync(ct);
        return ride is null ? Results.NotFound() : Results.Ok(ride);
    }

    private static async Task<IResult> Graph(string riderId, Guid id, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var recording = await (from ride in Visible(db, Viewer(context))
                               join profile in db.RiderProfiles on ride.UserId equals profile.UserId
                               where ride.UserId == riderId && ride.Id == id && profile.CompletedAtUtc != null
                               select ride.RecordingJson).SingleOrDefaultAsync(ct);
        return recording is null ? Results.NotFound() : Results.Ok(ActivityChart.FromRecording(ActivityRules.Read(recording)));
    }

    private static async Task<IResult> Avatar(string riderId, Guid id, Guid version, HttpContext context,
        AccountDbContext db, CancellationToken ct)
    {
        var image = await (from ride in Visible(db, Viewer(context))
                           join profile in db.RiderProfiles on ride.UserId equals profile.UserId
                           join avatar in db.ProfileAvatars on profile.UserId equals avatar.UserId
                           where ride.UserId == riderId && ride.Id == id && profile.CompletedAtUtc != null && avatar.Version == version
                           select avatar.Image).SingleOrDefaultAsync(ct);
        if (image is null) return Results.NotFound();
        context.Response.Headers.XContentTypeOptions = "nosniff";
        return Results.Bytes(image, "image/png");
    }

    private static IQueryable<ActivityEntry> Visible(AccountDbContext db, string viewer) =>
        db.Activities.AsNoTracking().Where(ride =>
            ride.Visibility == ProfileRules.PublicVisibility ||
            ride.Visibility == ProfileRules.FriendsVisibility && (ride.UserId == viewer ||
                db.FriendRequests.Any(friend => friend.Accepted &&
                    (friend.FirstUserId == viewer && friend.SecondUserId == ride.UserId ||
                     friend.SecondUserId == viewer && friend.FirstUserId == ride.UserId))));

    private static IQueryable<RecentRide> Summaries(AccountDbContext db, IQueryable<ActivityEntry> rides) =>
        from ride in rides
        join profile in db.RiderProfiles on ride.UserId equals profile.UserId
        join avatar in db.ProfileAvatars on ride.UserId equals avatar.UserId into avatars
        from avatar in avatars.DefaultIfEmpty()
        where profile.CompletedAtUtc != null
        select new RecentRide
        {
            Id = ride.Id,
            RiderId = ride.UserId,
            RiderName = profile.Values.DisplayName == "" ? profile.Values.FirstName + " " + profile.Values.LastName : profile.Values.DisplayName,
            AvatarVersion = (Guid?)avatar.Version,
            Name = ride.Name,
            EndedAtUtc = ride.EndedAtUtc,
            ActiveSeconds = ride.ActiveSeconds,
        };

    private static string Viewer(HttpContext context) => context.User.FindFirstValue(ClaimTypes.NameIdentifier)!;

    internal sealed class RecentRide
    {
        public Guid Id { get; init; }
        public required string RiderId { get; init; }
        public required string RiderName { get; init; }
        public Guid? AvatarVersion { get; init; }
        public required string Name { get; init; }
        public DateTimeOffset EndedAtUtc { get; init; }
        public double ActiveSeconds { get; init; }
    }
}
