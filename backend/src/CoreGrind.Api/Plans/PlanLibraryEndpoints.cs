using System.Text.Json;
using CoreGrind.Api.Accounts;
using CoreGrind.Api.InstanceReporting;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace CoreGrind.Api.Plans;

internal sealed class PlanReadiness
{
    public Guid Id { get; init; }
    public int Version { get; init; }
    public string? Name { get; init; }
    public bool IsCurrent { get; init; }
    public required string Status { get; init; }
    public string? Issue { get; init; }
    public int RequiredWorkoutCount { get; init; }
    public bool CanActivate => Status == "ready";
}

internal static class LibraryReadiness
{
    // Future calendar creation uses this lock in its transaction before checking Rows and writing the instance.
    public static Task LockAsync(AccountDbContext db, CancellationToken cancellation) =>
        db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(726003)", cancellation);

    public static IQueryable<PlanReadiness> Rows(AccountDbContext db, string source) =>
        from plan in db.HubPlanRevisions.AsNoTracking()
        where plan.Source == source
        let complete = plan.EntryJson != null && plan.ContentHash != null &&
            db.HubPlanWorkouts.Count(link => link.Source == plan.Source &&
                link.PlanId == plan.Id && link.PlanVersion == plan.Version) == plan.RequiredWorkoutCount &&
            !db.HubPlanWorkouts.Any(link => link.Source == plan.Source && link.PlanId == plan.Id &&
                link.PlanVersion == plan.Version &&
                !db.SharedWorkouts.Any(workout => workout.HubSource == link.Source &&
                    workout.PublicationId == link.WorkoutId && workout.HubVersion == link.WorkoutVersion &&
                    !workout.Retracted && workout.HubEntryJson != null && workout.ContentHash != null))
        select new PlanReadiness
        {
            Id = plan.Id, Version = plan.Version, Name = plan.Name, IsCurrent = plan.IsCurrent,
            Status = plan.Retracted ? "retracted" : plan.Blocked ? "blocked" : complete ? "ready" : "pending",
            Issue = plan.Issue ?? (complete ? null : plan.EntryJson == null
                ? "The exact plan export has not been saved and validated."
                : "An exact workout revision is unavailable locally."),
            RequiredWorkoutCount = plan.RequiredWorkoutCount,
        };
}

internal static class PlanLibraryEndpoints
{
    public const string Path = "/api/v1/training-plans";

    public static void AddPlanLibrary(this WebApplicationBuilder builder)
    {
        builder.Services.AddSingleton(services => HubSource.FromConfiguration(services.GetRequiredService<IConfiguration>()));
        builder.Services.AddHttpClient(HubPlanSync.ClientName, (services, client) =>
        {
            client.BaseAddress = services.GetRequiredService<HubSource>().BaseAddress;
            client.Timeout = TimeSpan.FromSeconds(30);
            client.MaxResponseContentBufferSize = HubPlanSync.MaximumResponseBytes;
        }).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false,
        }).AddHttpMessageHandler<HubInstanceHeaders>();
        builder.Services.AddScoped(services => new HubPlanSync(services.GetRequiredService<AccountDbContext>(),
            services.GetRequiredService<IHttpClientFactory>().CreateClient(HubPlanSync.ClientName),
            services.GetRequiredService<HubSource>(), services.GetRequiredService<TimeProvider>()));
        builder.Services.AddHostedService<HubPlanSyncWorker>();
    }

    public static void MapPlanLibrary(this WebApplication app)
    {
        var plans = app.MapGroup(Path).RequireAuthorization().WithTags("Training plans");
        plans.MapGet("/", async (AccountDbContext db, HubSource source, CancellationToken cancellation) =>
            Results.Ok(await LibraryReadiness.Rows(db, source.Key).OrderByDescending(plan => plan.IsCurrent)
                .ThenBy(plan => plan.Name).ThenBy(plan => plan.Id).ThenByDescending(plan => plan.Version)
                .ToListAsync(cancellation)));
        plans.MapPlanCatalog();
        plans.MapGet("/{id:guid}/versions/{version:int}/activation-readiness", CheckActivation);
        plans.MapPost("/{id:guid}/versions/{version:int}/activate", TrainingCalendarEndpoints.Activate)
            .AddEndpointFilter(CalendarSecurity.AuthorizeWrite);
        plans.MapGet("/sync-status", async (AccountDbContext db, HubSource source, CancellationToken cancellation) =>
        {
            var lastSuccessfulSyncAtUtc = await db.HubSyncCursors.AsNoTracking().Where(cursor => cursor.Source == source.Key)
                .Select(cursor => cursor.LastSuccessfulSyncAtUtc).SingleOrDefaultAsync(cancellation);
            return Results.Ok(new { lastSuccessfulSyncAtUtc });
        }).RequireAuthorization(policy => policy.RequireRole(Invitations.AdminRole));
        plans.MapPost("/sync", Sync).RequireAuthorization(policy => policy.RequireRole(Invitations.AdminRole));
    }

    private static async Task<IResult> CheckActivation(Guid id, int version, AccountDbContext db, HubSource source,
        CancellationToken cancellation)
    {
        var revision = await LibraryReadiness.Rows(db, source.Key)
            .SingleOrDefaultAsync(plan => plan.Id == id && plan.Version == version, cancellation);
        if (revision is null)
            return Results.Problem(statusCode: StatusCodes.Status404NotFound, title: "Plan revision is not available locally.");
        if (revision.CanActivate) return Results.Ok(revision);
        return Results.Json(revision, statusCode: StatusCodes.Status409Conflict);
    }

    private static async Task<IResult> Sync(HttpContext context, IAntiforgery antiforgery, HubPlanSync sync,
        CancellationToken cancellation)
    {
        try { await antiforgery.ValidateRequestAsync(context); }
        catch (AntiforgeryValidationException)
        {
            return Results.Problem(statusCode: StatusCodes.Status400BadRequest,
                title: "Security check failed. Refresh and try again.");
        }
        try { return Results.Ok(await sync.RunAsync(cancellation)); }
        catch (Exception exception) when (IsHubFailure(exception, cancellation))
        {
            return Results.Problem(statusCode: StatusCodes.Status502BadGateway,
                title: "Hub synchronization did not complete. Try again.");
        }
    }

    internal static bool IsHubFailure(Exception exception, CancellationToken cancellation) =>
        exception is HttpRequestException or JsonException ||
        exception is OperationCanceledException && !cancellation.IsCancellationRequested;
}

internal sealed class HubPlanSyncWorker(IServiceScopeFactory scopes, AccountAvailability availability, TimeProvider time,
    ILogger<HubPlanSyncWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!availability.Configured) return;
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(5), time);
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<HubPlanSync>().RunAsync(stoppingToken);
            }
            catch (Exception exception) when (PlanLibraryEndpoints.IsHubFailure(exception, stoppingToken) ||
                exception is NpgsqlException or DbUpdateException ||
                exception is InvalidOperationException { InnerException: NpgsqlException })
            {
                logger.LogWarning("Hub plan synchronization did not complete. It will retry on the next interval.");
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                logger.LogError(exception, "Hub plan synchronization failed. It will retry on the next interval.");
            }
        }
    }
}
