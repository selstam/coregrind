using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Activities;

/// <summary>
/// Storage limits for Bluetooth debug traces, shared by uploads and the hourly retention job. Every change
/// to an account's batches runs in a transaction holding <see cref="LockAsync"/> for that account, so counts
/// and deletions always see a consistent state across API instances.
/// </summary>
internal static class BluetoothDebugQuota
{
    public const int RideBatchLimit = 2048;
    // About 48 hours of riding at typical event rates, at most 256 MiB of batches per account.
    // Must stay at least RideBatchLimit, so the ride being uploaded always fits.
    public const int AccountBatchLimit = 2 * RideBatchLimit;
    public static readonly TimeSpan OrphanAge = TimeSpan.FromDays(1);

    private static string LockKey(string owner) => $"bluetooth-debug:{owner}";

    /// <summary>Waits for the account lock. Uploads use this.</summary>
    public static Task LockAsync(AccountDbContext db, string owner, CancellationToken ct) =>
        db.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_advisory_xact_lock(hashtextextended({LockKey(owner)}, 0))", ct);

    /// <summary>Takes the account lock only if it is free. Retention uses this to skip busy accounts.</summary>
    public static Task<bool> TryLockAsync(AccountDbContext db, string owner, CancellationToken ct) =>
        db.Database.SqlQuery<bool>(
            $"""SELECT pg_try_advisory_xact_lock(hashtextextended({LockKey(owner)}, 0)) AS "Value" """)
            .SingleAsync(ct);

    /// <summary>
    /// Deletes whole rides, least recently uploaded first, until the account holds at most
    /// <paramref name="limit"/> batches. The <paramref name="keep"/> ride is never deleted.
    /// Call inside a transaction that holds the account lock.
    /// </summary>
    public static async Task TrimAsync(AccountDbContext db, string owner, int limit, Guid? keep, CancellationToken ct)
    {
        var account = db.ActivityBluetoothDebugBatches.Where(batch => batch.UserId == owner);
        var excess = await account.CountAsync(ct) - limit;
        if (excess <= 0) return;
        var rides = await account.Where(batch => keep == null || batch.ActivityId != keep)
            .GroupBy(batch => batch.ActivityId)
            .Select(group => new { ActivityId = group.Key, Batches = group.Count(),
                LastReceivedAtUtc = group.Max(batch => batch.ReceivedAtUtc) })
            .OrderBy(ride => ride.LastReceivedAtUtc).ThenBy(ride => ride.ActivityId)
            .ToListAsync(ct);
        var evicted = new List<Guid>();
        foreach (var ride in rides)
        {
            if (excess <= 0) break;
            evicted.Add(ride.ActivityId);
            excess -= ride.Batches;
        }
        await account.Where(batch => evicted.Contains(batch.ActivityId)).ExecuteDeleteAsync(ct);
    }

    /// <summary>
    /// Deletes traces whose activity has not been saved a day after their last batch, and trims accounts
    /// that are over the cap. Each account is handled in its own transaction under the account lock. An
    /// account whose lock is held, by an upload in progress, is skipped and left to the next hourly run.
    /// Returns the number of accounts skipped.
    /// </summary>
    public static async Task<int> PruneAsync(AccountDbContext db, DateTimeOffset now, CancellationToken ct)
    {
        var skipped = 0;
        var cutoff = now - OrphanAge;
        var orphanOwners = await Orphaned(db, cutoff).Select(batch => batch.UserId).Distinct().ToListAsync(ct);
        var overCap = await db.ActivityBluetoothDebugBatches.GroupBy(batch => batch.UserId)
            .Where(group => group.Count() > AccountBatchLimit).Select(group => group.Key).ToListAsync(ct);
        foreach (var owner in orphanOwners.Union(overCap).Order(StringComparer.Ordinal))
        {
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            if (!await TryLockAsync(db, owner, ct))
            {
                // Disposing the transaction rolls it back; nothing was changed for this account.
                skipped++;
                continue;
            }
            // Re-evaluate under the lock: an upload may have committed since the candidates were listed.
            await Orphaned(db, cutoff).Where(batch => batch.UserId == owner).ExecuteDeleteAsync(ct);
            await TrimAsync(db, owner, AccountBatchLimit, keep: null, ct);
            await transaction.CommitAsync(ct);
        }
        return skipped;
    }

    private static IQueryable<ActivityBluetoothDebugBatch> Orphaned(AccountDbContext db, DateTimeOffset cutoff) =>
        db.ActivityBluetoothDebugBatches.Where(batch =>
            !db.Activities.Any(activity => activity.UserId == batch.UserId && activity.Id == batch.ActivityId) &&
            !db.ActivityBluetoothDebugBatches.Any(other => other.UserId == batch.UserId &&
                other.ActivityId == batch.ActivityId && other.ReceivedAtUtc > cutoff));
}
