using CoreGrind.Core.Activities;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace CoreGrind.Api.Integrations;

internal interface IActivityDestination
{
    string Key { get; }
    Task Deliver(ActivityDelivery delivery, CancellationToken ct);
}

internal static class IntegrationLock
{
    public static async Task<IDbContextTransaction> Acquire(AccountDbContext db, string owner, string destination, CancellationToken ct)
    {
        var transaction = await db.Database.BeginTransactionAsync(ct);
        try
        {
            var key = $"coregrind/integrations/{owner}/{destination}";
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))", ct);
            return transaction;
        }
        catch
        {
            await transaction.DisposeAsync();
            throw;
        }
    }
}

internal sealed class ActivityDeliveryWorker(IServiceScopeFactory scopes, ILogger<ActivityDeliveryWorker> logger) : BackgroundService
{
    private DateTimeOffset _nextCleanup;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
        do
        {
            try { await Work(stoppingToken); }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception exception)
            {
                logger.LogWarning("Activity delivery worker cycle failed ({ErrorType}).", exception.GetType().Name);
                await Task.Delay(TimeSpan.FromSeconds(15), stoppingToken);
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task Work(CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var services = scope.ServiceProvider;
        var db = services.GetRequiredService<AccountDbContext>();
        var destinations = services.GetServices<IActivityDestination>().ToDictionary(destination => destination.Key);
        var keys = destinations.Keys.ToArray();
        var now = DateTimeOffset.UtcNow;
        if (_nextCleanup <= now)
        {
            await db.ActivityDeliveries.Where(d => d.ProviderIdsExpireAtUtc <= now &&
                    (d.State == DeliveryState.Sent || d.State == DeliveryState.Failed))
                .ExecuteUpdateAsync(set => set
                    .SetProperty(d => d.RemoteActivityId, (string?)null)
                    .SetProperty(d => d.State, d => d.UploadId != null && d.State == DeliveryState.Failed
                        ? DeliveryState.Unconfirmed : d.State)
                    .SetProperty(d => d.UploadId, (string?)null)
                    .SetProperty(d => d.ProviderIdsExpireAtUtc, (DateTimeOffset?)null), ct);
            _nextCleanup = now.AddMinutes(10);
        }
        var queue = await db.ActivityDeliveries.AsNoTracking()
            .Where(d => keys.Contains(d.Destination) && d.DueAtUtc <= now &&
                (d.State == DeliveryState.Queued || d.State == DeliveryState.Processing || d.State == DeliveryState.Submitting))
            .OrderBy(d => d.DueAtUtc).Take(16).ToArrayAsync(ct);
        foreach (var item in queue)
        {
            var claimed = item.State == DeliveryState.Queued;
            var query = db.ActivityDeliveries.Where(d => d.UserId == item.UserId && d.ActivityId == item.ActivityId &&
                d.Destination == item.Destination);
            // Commit the attempt before any external POST. A crash or lost response leaves
            // an unconfirmed attempt, never a new POST on restart.
            if (claimed && await query.Where(d => d.State == DeliveryState.Queued && d.DueAtUtc <= now)
                .ExecuteUpdateAsync(set => set
                    .SetProperty(d => d.State, DeliveryState.Submitting)
                    .SetProperty(d => d.DueAtUtc, DateTimeOffset.UtcNow.AddMinutes(2)), ct) == 0)
                continue;

            await using var transaction = await IntegrationLock.Acquire(db, item.UserId, item.Destination, ct);
            var delivery = await query.SingleOrDefaultAsync(ct);
            if (delivery is null) continue;
            if (claimed && delivery.State == DeliveryState.Submitting ||
                delivery.State == DeliveryState.Processing && delivery.DueAtUtc <= DateTimeOffset.UtcNow)
            {
                await destinations[delivery.Destination].Deliver(delivery, ct);
            }
            else if (delivery.State == DeliveryState.Submitting && delivery.DueAtUtc <= DateTimeOffset.UtcNow)
            {
                delivery.State = DeliveryState.Unconfirmed;
            }
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
            db.ChangeTracker.Clear();
        }
    }
}

internal static class IntegrationRegistration
{
    public static void AddActivityIntegrations(this WebApplicationBuilder builder)
    {
        var section = builder.Configuration.GetSection("Integrations:Strava");
        var options = new StravaOptions(section["ClientId"], section["ClientSecret"], section["CallbackUrl"], section["WebhookSecret"]);
        builder.Services.AddSingleton(options);
        builder.Services.AddScoped<StravaConnection>();
        // Strava requests include credentials and OAuth codes. Suppress request logging for this client.
        builder.Services.AddHttpClient<StravaClient>(client => client.Timeout = TimeSpan.FromSeconds(15))
            .RemoveAllLoggers()
            .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
        if (!options.Configured || string.IsNullOrWhiteSpace(builder.Configuration.GetConnectionString("Postgres"))) return;
        builder.Services.AddScoped<IActivityDestination, StravaDestination>();
        builder.Services.AddHostedService<ActivityDeliveryWorker>();
    }
}
