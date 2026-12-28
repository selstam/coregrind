using System.Net;
using System.Net.Sockets;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

/// <summary>
/// Counts failed password sign-ins per account and client address. Five failures within the window lock
/// sign-in to that account from that address only, so someone who knows an email address cannot lock the
/// account for everyone else. The per-IP credential rate limit still applies on top of this.
/// </summary>
internal sealed class SignInLockout(AccountDbContext db, TimeProvider time)
{
    internal const int MaxFailures = 5;
    internal static readonly TimeSpan Window = TimeSpan.FromMinutes(15);
    internal static readonly TimeSpan Duration = TimeSpan.FromMinutes(15);
    internal static readonly TimeSpan RecordTimeout = TimeSpan.FromSeconds(5);

    /// <summary>
    /// The address that failures are counted against. An IPv6 client usually controls a whole /64, so the
    /// prefix counts as one address; otherwise rotating addresses would bypass the lock.
    /// </summary>
    internal static string ClientKey(IPAddress? address)
    {
        if (address is null) return "unknown";
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
        if (address.AddressFamily != AddressFamily.InterNetworkV6) return address.ToString();
        var bytes = address.GetAddressBytes();
        Array.Clear(bytes, 8, 8);
        return $"{new IPAddress(bytes)}/64";
    }

    public Task<bool> IsLockedAsync(string userId, string client, CancellationToken cancellation)
    {
        var now = time.GetUtcNow();
        return db.AccountSignInFailures.AnyAsync(failure => failure.UserId == userId &&
            failure.ClientKey == client && failure.LockedUntilUtc > now, cancellation);
    }

    /// <summary>
    /// Records a verified wrong password. Runs with its own short timeout rather than the request's, so a
    /// client that disconnects after the password check cannot avoid having the failure counted.
    /// </summary>
    public async Task RecordFailureAsync(string userId, string client)
    {
        using var timeout = new CancellationTokenSource(RecordTimeout);
        var now = time.GetUtcNow();
        var windowStart = now - Window;
        var lockedUntil = now + Duration;
        // One statement, so concurrent failures from the same address are all counted. Only failures inside
        // the window count: the row keeps the newest few failure times and drops older ones. Reaching the
        // limit sets the lock and empties the list, so the count starts over when the lock ends.
        try
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO account_sign_in_failures AS f
                    (user_id, client_key, failed_at_utc, last_failed_at_utc, locked_until_utc)
                VALUES ({userId}, {client}, ARRAY[{now}], {now}, NULL)
                ON CONFLICT (user_id, client_key) DO UPDATE SET
                    failed_at_utc = CASE
                        WHEN (SELECT count(*) FROM unnest(f.failed_at_utc) AS t WHERE t > {windowStart}) + 1 >= {MaxFailures}
                            THEN ARRAY[]::timestamptz[]
                        ELSE ARRAY(SELECT t FROM unnest(f.failed_at_utc) AS t WHERE t > {windowStart}
                            ORDER BY t DESC LIMIT {MaxFailures - 1}) || EXCLUDED.last_failed_at_utc END,
                    locked_until_utc = CASE
                        WHEN (SELECT count(*) FROM unnest(f.failed_at_utc) AS t WHERE t > {windowStart}) + 1 >= {MaxFailures}
                            THEN {lockedUntil}
                        ELSE f.locked_until_utc END,
                    last_failed_at_utc = EXCLUDED.last_failed_at_utc
                """, timeout.Token);
        }
        catch (OperationCanceledException exception) when (timeout.IsCancellationRequested)
        {
            // A slow database, not a cancelled request: let the account middleware answer 503.
            throw new TimeoutException("Recording a failed sign-in timed out.", exception);
        }
    }

    public Task ClearAsync(string userId, string client, CancellationToken cancellation) =>
        db.AccountSignInFailures.Where(failure => failure.UserId == userId && failure.ClientKey == client)
            .ExecuteDeleteAsync(cancellation);

    /// <summary>Deletes failures whose window and lock have both passed. Called by the hourly retention job.</summary>
    internal static Task PruneAsync(AccountDbContext db, DateTimeOffset now, CancellationToken cancellation)
    {
        var windowStart = now - Window;
        return db.AccountSignInFailures.Where(failure => failure.LastFailedAtUtc <= windowStart &&
                (failure.LockedUntilUtc == null || failure.LockedUntilUtc <= now))
            .ExecuteDeleteAsync(cancellation);
    }
}
