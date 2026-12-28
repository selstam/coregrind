using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Social;

internal sealed class RideCheers(LiveRideStore store, TimeProvider clock)
{
    private static readonly TimeSpan Cooldown = TimeSpan.FromSeconds(5);
    // The live store runs on one API instance. Serialize durable changes with registration and finish.
    private readonly SemaphoreSlim writes = new(1);

    internal async Task<int> Publish(AccountDbContext db, Guid id, string owner, string riderName,
        RideUpdate update, Guid? avatarVersion, CancellationToken ct, HashSet<string>? friends = null)
    {
        if (update.Plan is null && update.State != "finished")
            return store.Publish(id, owner, riderName, update, avatarVersion);

        await writes.WaitAsync(ct);
        try
        {
            var state = await db.RideCheers.FindAsync([owner, id], ct);
            if (state is not null && !SameStart(state.StartedAtUtc, update.StartedAtUtc)) return 409;
            if (state?.Ended == true)
            {
                store.Seal(id, owner, update.StartedAtUtc, state.Total);
                return 204;
            }
            var status = store.Publish(id, owner, riderName, update, avatarVersion, state?.Total ?? 0, friends);
            if (status == 204 && update.State == "finished")
                await Seal(db, id, owner, update.StartedAtUtc, state, ct);
            return status;
        }
        finally { writes.Release(); }
    }

    internal async Task<int?> FinishActivity(AccountDbContext db, Guid id, string owner,
        DateTimeOffset startedAtUtc, CancellationToken ct)
    {
        await writes.WaitAsync(ct);
        try
        {
            var state = await db.RideCheers.FindAsync([owner, id], ct);
            if (state is not null && !SameStart(state.StartedAtUtc, startedAtUtc)) return null;
            return await Seal(db, id, owner, startedAtUtc, state, ct);
        }
        finally { writes.Release(); }
    }

    private async Task<int> Seal(AccountDbContext db, Guid id, string owner, DateTimeOffset startedAtUtc,
        RideCheerState? state, CancellationToken ct)
    {
        if (state is null)
        {
            state = new() { Id = id, OwnerId = owner, StartedAtUtc = startedAtUtc };
            db.RideCheers.Add(state);
        }
        state.Ended = true;
        await db.SaveChangesAsync(ct);
        store.Seal(id, owner, startedAtUtc, state.Total);
        await db.RideCheerRequests.Where(r => r.OwnerId == owner && r.RideId == id).ExecuteDeleteAsync(ct);
        return state.Total;
    }

    /// <summary>
    /// Deletes individual cheer requests of rides that can no longer accept cheers because they started
    /// longer ago than the live session lifetime. The per-ride total stays, so a late offline activity
    /// sync still records the ride's cheers. Rides sealed normally have already lost their requests.
    /// </summary>
    internal static Task<int> ExpireRequestsAsync(AccountDbContext db, DateTimeOffset now, CancellationToken ct)
    {
        // CheerableRide accepts a ride only while StartedAtUtc >= now - SessionLifetime.
        var cutoff = now - LiveRideStore.SessionLifetime;
        return db.RideCheerRequests.Where(request => db.RideCheers.Any(ride =>
                ride.OwnerId == request.OwnerId && ride.Id == request.RideId && ride.StartedAtUtc < cutoff))
            .ExecuteDeleteAsync(ct);
    }

    internal async Task<RideCheerResult> Send(AccountDbContext db, Guid id, Guid requestId,
        string connectionId, string viewer, CancellationToken ct)
    {
        if (requestId == Guid.Empty) return new("unavailable");
        await writes.WaitAsync(ct);
        try
        {
            if (store.CheerableRide(id, connectionId, viewer) is not { } ride)
                return new("unavailable");
            var state = await db.RideCheers.FindAsync([ride.Owner, id], ct);
            if (state is not null && (state.Ended || !SameStart(state.StartedAtUtc, ride.StartedAtUtc)))
                return new("unavailable");
            if (state is not null) store.SetCheerCount(id, state.Total);

            var duplicate = await db.RideCheerRequests.AnyAsync(r =>
                r.OwnerId == ride.Owner && r.RideId == id && r.ViewerId == viewer && r.RequestId == requestId, ct);
            var last = await LastCheer(db, id, ride.Owner, viewer, ct);
            var now = clock.GetUtcNow();
            var remaining = Remaining(last, now);
            if (duplicate) return new("duplicate", state!.Total, remaining);
            if (remaining > 0) return new("cooldown", state!.Total, remaining);
            if (store.CheerableRide(id, connectionId, viewer) is null || state?.Total == int.MaxValue)
                return new("unavailable");

            if (state is null)
            {
                state = new() { Id = id, OwnerId = ride.Owner, StartedAtUtc = ride.StartedAtUtc };
                db.RideCheers.Add(state);
            }
            state.Total++;
            db.RideCheerRequests.Add(new()
                { RideId = id, OwnerId = ride.Owner, ViewerId = viewer, RequestId = requestId, AcceptedAtUtc = now });
            // Once authorized, complete the write even if the caller loses its connection.
            await db.SaveChangesAsync();
            store.SetCheerCount(id, state.Total);
            return new("accepted", state.Total, (int)Cooldown.TotalMilliseconds);
        }
        finally { writes.Release(); }
    }

    internal async Task<int> Remaining(AccountDbContext db, Guid id, string connectionId, string viewer, CancellationToken ct) =>
        store.CheerableRide(id, connectionId, viewer) is { } ride
            ? Remaining(await LastCheer(db, id, ride.Owner, viewer, ct), clock.GetUtcNow()) : 0;

    private static Task<DateTimeOffset?> LastCheer(AccountDbContext db, Guid id, string owner, string viewer, CancellationToken ct) =>
        db.RideCheerRequests.Where(r => r.OwnerId == owner && r.RideId == id && r.ViewerId == viewer)
            .OrderByDescending(r => r.AcceptedAtUtc).Select(r => (DateTimeOffset?)r.AcceptedAtUtc).FirstOrDefaultAsync(ct);

    private static int Remaining(DateTimeOffset? last, DateTimeOffset now) =>
        last is { } accepted ? (int)Math.Clamp(Math.Ceiling((accepted + Cooldown - now).TotalMilliseconds), 0, Cooldown.TotalMilliseconds) : 0;

    // PostgreSQL instants have microsecond precision.
    private static bool SameStart(DateTimeOffset stored, DateTimeOffset reported) =>
        stored.UtcTicks / 10 == reported.UtcTicks / 10;
}
