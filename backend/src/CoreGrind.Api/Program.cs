using CoreGrind.Api.Accounts;
using CoreGrind.Api;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using CoreGrind.Infrastructure.Security;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using CoreGrind.Api.Library;
using CoreGrind.Api.Activities;
using CoreGrind.Api.Integrations;
using CoreGrind.Api.Social;
using CoreGrind.Api.Plans;
using CoreGrind.Api.Fitness;
using CoreGrind.Api.InstanceReporting;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.HttpOverrides;
using System.Net;
using System.Text.Json;

if (args.Contains("--reset-password", StringComparer.Ordinal) && args.Length != 1)
{
    Console.Error.WriteLine("Use --reset-password alone. Account details and passwords are entered interactively.");
    Environment.ExitCode = 2;
    return;
}

var grantingAdmin = args.Contains("--grant-admin", StringComparer.Ordinal);
var builder = WebApplication.CreateBuilder(grantingAdmin ? [] : args);

builder.Logging.ClearProviders();
builder.Logging.AddJsonConsole();
builder.Services.AddOpenApi();
builder.Services.AddHealthChecks();
builder.Services.AddProblemDetails();
builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = 16 * 1024);
builder.AddAccounts();
builder.Services.AddSingleton<SmtpEmailSender>();
builder.Services.AddSingleton(new InstanceEncryption(Environment.GetEnvironmentVariable(InstanceEncryption.EnvironmentVariable)));
builder.Services.AddScoped<SmtpConfiguration>();
builder.Services.AddSingleton(new SetupToken(Environment.GetEnvironmentVariable(SetupToken.VariableName)));
builder.Services.AddScoped<InstanceSetup>();
builder.Services.AddScoped<SetupState>();
builder.Services.AddSingleton(services => PublicSiteOrigin.Parse(
    services.GetRequiredService<IConfiguration>()["COREGRIND_PUBLIC_URL"],
    services.GetRequiredService<IHostEnvironment>().IsDevelopment()));
builder.Services.AddScoped<TemplatedEmailSender>();
builder.Services.AddScoped<ITemplatedEmailSender>(services => services.GetRequiredService<TemplatedEmailSender>());
builder.AddActivityIntegrations();
builder.Services.AddSingleton(TimeProvider.System);
builder.AddPlanLibrary();
builder.AddHubMetrics();
builder.AddFitness();
builder.Services.AddSingleton<LiveRideStore>();
builder.Services.AddSingleton<RideCheers>();
builder.Services.AddHostedService<LiveRideBroadcast>();
builder.Services.AddSignalR(options => options.MaximumReceiveMessageSize = 4096);

var app = builder.Build();

if (grantingAdmin)
{
    Environment.ExitCode = await GrantAdminCommand.RunAsync(app.Services, args);
    return;
}

if (args.Contains("--reset-password", StringComparer.Ordinal))
{
    Environment.ExitCode = await PasswordRecoveryCommand.RunAsync(app.Services);
    return;
}

var migrationOnly = args.Contains("--migrate", StringComparer.Ordinal);
if (app.Services.GetRequiredService<AccountAvailability>().Configured)
{
    app.Logger.LogInformation("Checking PostgreSQL migrations.");
    await using var scope = app.Services.CreateAsyncScope();
    var database = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
    await database.Database.MigrateAsync();
    if (!migrationOnly) await SetupState.RecognizeExistingInstanceAsync(database, CancellationToken.None);
    // First start creates the identity this installation uses towards CoreGrind Hub.
    await app.Services.GetRequiredService<InstanceIdentityProvider>().GetAsync(CancellationToken.None);
    app.Logger.LogInformation("PostgreSQL schema is current.");
}
else if (migrationOnly)
{
    throw new InvalidOperationException("Set ConnectionStrings:Postgres before running migrations.");
}
if (migrationOnly) return;

app.UseExceptionHandler();
var trustedFrontend = builder.Configuration["ReverseProxy:TrustedFrontend"];
if (!string.IsNullOrWhiteSpace(trustedFrontend))
{
    if (!IPAddress.TryParse(trustedFrontend, out var frontendAddress))
        throw new InvalidOperationException("ReverseProxy:TrustedFrontend must be the frontend proxy's IP address.");

    var forwarding = new ForwardedHeadersOptions
    {
        ForwardedHeaders = ForwardedHeaders.XForwardedProto | ForwardedHeaders.XForwardedFor,
        ForwardLimit = 1,
    };
    forwarding.KnownIPNetworks.Clear();
    forwarding.KnownProxies.Clear();
    forwarding.KnownProxies.Add(frontendAddress);
    app.UseForwardedHeaders(forwarding);
}
const string instancePath = "/api/v1/instance";
app.UseWhen(context => context.Request.Path.StartsWithSegments("/api/v1/account") || context.Request.Path.StartsWithSegments("/api/v1/library") || context.Request.Path.StartsWithSegments("/api/v1/activities") || context.Request.Path.StartsWithSegments(SocialEndpoints.Path) || context.Request.Path.StartsWithSegments(instancePath) || context.Request.Path.StartsWithSegments(PlanLibraryEndpoints.Path) || context.Request.Path.StartsWithSegments(TrainingCalendarEndpoints.Path) || context.Request.Path.StartsWithSegments(FitnessEndpoints.Path), accounts =>
{
    accounts.Use(async (context, next) =>
    {
        context.Response.Headers.CacheControl = "no-cache, no-store";
        if (context.Request.Path.StartsWithSegments("/api/v1/library") && context.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
            limit.MaxRequestBodySize = CoreGrind.Core.Workouts.WorkoutJson.MaximumBytes + 4096;
        if (context.Request.Path.StartsWithSegments("/api/v1/activities") && context.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } activityLimit)
            activityLimit.MaxRequestBodySize = context.Request.Path.Value?.EndsWith("/sync", StringComparison.Ordinal) == true
                ? CoreGrind.Core.Activities.ActivityRules.MaximumBytes
                : context.Request.Path.Value == "/api/v1/activities/import"
                    ? CoreGrind.Api.Activities.ActivityFitImport.MaximumBytes : 64 * 1024;
        if (app.Environment.IsProduction() && !context.Request.IsHttps)
        {
            await Results.Problem(statusCode: 400, title: "Accounts require HTTPS.").ExecuteAsync(context);
            return;
        }
        if (!app.Services.GetRequiredService<AccountAvailability>().Configured)
        {
            await Results.Problem(statusCode: 503, title: "Accounts are not configured on this server.").ExecuteAsync(context);
            return;
        }
        if (context.Request.Path.StartsWithSegments(SocialEndpoints.Path + "/rides") &&
            context.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } liveLimit)
            liveLimit.MaxRequestBodySize = LiveRideStore.MaximumRegistrationBytes;
        if (context.Request.Path.StartsWithSegments(SocialEndpoints.HubPath) &&
            context.Request.Headers.TryGetValue("Origin", out var origin) &&
            !string.Equals(origin, $"{context.Request.Scheme}://{context.Request.Host}", StringComparison.OrdinalIgnoreCase))
        {
            context.Response.StatusCode = 403;
            return;
        }
        try { await next(context); }
        catch (Exception exception) when (exception is NpgsqlException or TimeoutException ||
            exception is DbUpdateException { InnerException: NpgsqlException } or
                InvalidOperationException { InnerException: NpgsqlException })
        {
            app.Logger.LogWarning("Account database is unavailable.");
            if (context.Response.HasStarted) throw;
            context.Response.Clear();
            context.Response.Headers.CacheControl = "no-cache, no-store";
            await Results.Problem(statusCode: 503, title: "Accounts are temporarily unavailable. Try again.").ExecuteAsync(context);
        }
    });
});
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
app.MapAccountEndpoints();
app.MapLibraryEndpoints();
app.MapPlanLibrary();
app.MapTrainingCalendar();
app.MapActivityEndpoints();
app.MapFitnessEndpoints();
app.MapIntegrationEndpoints();
app.MapSocialEndpoints();
if (app.Environment.IsDevelopment())
{
    app.MapOpenApi().AllowAnonymous();
}

app.MapHealthChecks("/health").AllowAnonymous();
app.MapGet("/api/v1/info", (IHostEnvironment environment) => Results.Ok(new ApplicationInfo(
    "CoreGrind",
    ApplicationBuild.Version,
    environment.EnvironmentName,
    ApplicationBuild.BuildId,
    ApplicationBuild.CommitSha)))
    .WithName("GetApplicationInfo")
    .WithTags("Application").AllowAnonymous();
app.MapGet(instancePath, async (AccountDbContext db, CancellationToken cancellation) =>
{
    var nameJson = await db.SystemSettings
        .Where(setting => setting.Key == SystemSetting.InstanceNameKey)
        .Select(setting => setting.ValueJson)
        .SingleOrDefaultAsync(cancellation);
    var name = nameJson is null ? null : JsonSerializer.Deserialize<string>(nameJson)?.Trim();
    return Results.Ok(new { name = string.IsNullOrEmpty(name) ? null : name });
})
    .WithName("GetInstance")
    .WithTags("Application").AllowAnonymous();

app.Run();

internal sealed record ApplicationInfo(string Name, string Version, string Environment, string BuildId, string? CommitSha);

public partial class Program;
