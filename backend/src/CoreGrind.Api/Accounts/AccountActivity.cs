using System.Net;
using System.Security.Claims;
using CoreGrind.Api.Activities;
using CoreGrind.Api.Social;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;

namespace CoreGrind.Api.Accounts;

internal sealed class AccountActivity(AccountDbContext db, TimeProvider time, IConfiguration configuration)
{
    public async Task RecordSignInAsync(HttpContext context, string userId, string kind)
    {
        var now = time.GetUtcNow();
        var ip = Normalize(context.Connection.RemoteIpAddress);
        if (IPAddress.TryParse(configuration["ReverseProxy:TrustedFrontend"], out var frontend) &&
            ip?.Equals(Normalize(frontend)) == true)
            ip = null;
        var browser = BrowserDetails.From(context.Request);
        db.AccountSignIns.Add(new(Guid.NewGuid(), userId, now, kind, ip,
            browser.Family, browser.MajorVersion, browser.OperatingSystem));
        await db.SaveChangesAsync(context.RequestAborted);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO account_last_active (user_id, last_active_at_utc, last_signed_in_at_utc)
            VALUES ({userId}, {now}, {now})
            ON CONFLICT (user_id) DO UPDATE SET
                last_active_at_utc = greatest(account_last_active.last_active_at_utc, EXCLUDED.last_active_at_utc),
                last_signed_in_at_utc = greatest(account_last_active.last_signed_in_at_utc, EXCLUDED.last_signed_in_at_utc)
            """, context.RequestAborted);
    }

    public async Task<IResult> RecordForegroundAsync(HttpContext context)
    {
        var userId = context.User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (userId is null || context.Request.Headers["X-CoreGrind-Owner"] != userId)
            return Results.Conflict();
        var now = time.GetUtcNow();
        await TouchAsync(userId, now, now.AddMinutes(-15), context.RequestAborted);
        return Results.NoContent();
    }

    private static IPAddress? Normalize(IPAddress? address) =>
        address is { IsIPv4MappedToIPv6: true } ? address.MapToIPv4() : address;

    private Task TouchAsync(string userId, DateTimeOffset now, DateTimeOffset cutoff, CancellationToken cancellation) =>
        db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO account_last_active (user_id, last_active_at_utc)
            VALUES ({userId}, {now})
            ON CONFLICT (user_id) DO UPDATE SET last_active_at_utc = EXCLUDED.last_active_at_utc
            WHERE account_last_active.last_active_at_utc <= {cutoff}
            """, cancellation);
}

public sealed class AccountActivityRetentionOptions
{
    public int IpDays { get; set; } = 30;
    public int HistoryDays { get; set; } = 90;
}

internal sealed class AccountActivityRetention(
    IServiceScopeFactory scopes, IOptions<AccountActivityRetentionOptions> options, TimeProvider time,
    ILogger<AccountActivityRetention> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1), time);
        do
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await PruneAsync(scope.ServiceProvider.GetRequiredService<AccountDbContext>(),
                    time.GetUtcNow(), options.Value, stoppingToken);
            }
            catch (Exception exception) when (exception is NpgsqlException or TimeoutException ||
                exception is InvalidOperationException { InnerException: NpgsqlException })
            {
                logger.LogWarning("Account activity retention could not apply its policy. It will retry.");
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                logger.LogError(exception, "Account activity retention failed. It will retry.");
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    internal static async Task PruneAsync(AccountDbContext db, DateTimeOffset now,
        AccountActivityRetentionOptions policy, CancellationToken cancellation)
    {
        var historyCutoff = now.AddDays(-policy.HistoryDays);
        var ipCutoff = now.AddDays(-policy.IpDays);
        await db.RevokedBrowserSessions.Where(session => session.ExpiresAtUtc <= now).ExecuteDeleteAsync(cancellation);
        await db.AccountSignIns.Where(row => row.SignedInAtUtc <= historyCutoff).ExecuteDeleteAsync(cancellation);
        await db.AccountSignIns.Where(row => row.SignedInAtUtc <= ipCutoff && row.ClientIp != null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(row => row.ClientIp, (IPAddress?)null), cancellation);
        await db.ConnectionDiagnostics.Where(row => row.ReceivedAtUtc <= historyCutoff &&
                (row.BrowserFamily != null || row.BrowserMajorVersion != null || row.OperatingSystem != null))
            .ExecuteUpdateAsync(setters => setters.SetProperty(row => row.BrowserFamily, (string?)null)
                .SetProperty(row => row.BrowserMajorVersion, (int?)null)
                .SetProperty(row => row.OperatingSystem, (string?)null), cancellation);
        await SignInLockout.PruneAsync(db, now, cancellation);
        await RideCheers.ExpireRequestsAsync(db, now, cancellation);
        await BluetoothDebugQuota.PruneAsync(db, now, cancellation);
    }
}
