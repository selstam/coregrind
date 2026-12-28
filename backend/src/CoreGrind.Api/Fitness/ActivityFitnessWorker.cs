using CoreGrind.Infrastructure.Accounts;

namespace CoreGrind.Api.Fitness;

/// <summary>
/// Once after startup, calculates stored fitness metrics for rides saved before they existed or before the
/// current <see cref="Core.Fitness.FitnessParameters.MetricsVersion"/> (ADR 0042). If it has not finished
/// when a rider opens a fitness view, that request calculates the rider's own rides first.
/// </summary>
internal sealed class ActivityFitnessWorker(IServiceScopeFactory scopes, ILogger<ActivityFitnessWorker> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await Task.Yield();
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            var calculated = await ActivityFitness.RecalculateAll(db, stoppingToken);
            if (calculated > 0) logger.LogInformation("Calculated fitness metrics for {Count} rides.", calculated);
            var dated = await Plans.ActivityCalendarLink.BackfillStartDates(db, stoppingToken);
            if (dated > 0) logger.LogInformation("Set calendar dates for {Count} older rides.", dated);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
        catch (Exception exception)
        {
            logger.LogWarning("Fitness metrics calculation failed ({ErrorType}); rides are calculated when first requested.",
                exception.GetType().Name);
        }
    }
}
