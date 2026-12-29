using System.Security.Claims;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

public static class EmailPreferenceEndpoints
{
    private static readonly string[] OptionalCategories =
        [EmailPreferenceCategories.TrainingMilestones, EmailPreferenceCategories.TrainingReminders, "coreGrindNews"];

    public static void MapEmailPreferenceEndpoints(this RouteGroupBuilder accounts)
    {
        accounts.MapGet("/email-preferences", Get).RequireAuthorization();
        accounts.MapPost("/email-preferences", Save).RequireAuthorization();
    }

    private static async Task<IResult> Get(HttpContext context, AccountDbContext db,
        CancellationToken cancellation)
    {
        var userId = context.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
        var saved = await db.EmailPreferences.AsNoTracking()
            .Where(preference => preference.UserId == userId)
            .ToDictionaryAsync(preference => preference.Category, preference => preference.Enabled,
                cancellation);
        return Results.Ok(new EmailPreferencesResponse(
            new EmailPreferenceValue("accountSecurity", true),
            new EmailPreferenceValue(EmailPreferenceCategories.TrainingMilestones,
                saved.GetValueOrDefault(EmailPreferenceCategories.TrainingMilestones, true)),
            new EmailPreferenceValue(EmailPreferenceCategories.TrainingReminders,
                saved.GetValueOrDefault(EmailPreferenceCategories.TrainingReminders, true)),
            new EmailPreferenceValue("coreGrindNews", saved.GetValueOrDefault("coreGrindNews", true))));
    }

    private static async Task<IResult> Save(EmailPreferenceRequest? request, HttpContext context,
        AccountDbContext db, CancellationToken cancellation)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.Category) || request.Enabled is null ||
            !OptionalCategories.Contains(request.Category, StringComparer.Ordinal))
            return Results.Problem(statusCode: 400, title: "Choose a valid email preference.");

        var userId = context.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
        if (context.Request.Headers["X-CoreGrind-Owner"] != userId)
            return Results.Problem(statusCode: 409, title: "The signed-in account changed. Refresh and try again.");

        // A single upsert handles simultaneous first writes without a unique-key race.
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO email_preferences (user_id, category, enabled)
            VALUES ({userId}, {request.Category}, {request.Enabled.Value})
            ON CONFLICT (user_id, category) DO UPDATE SET enabled = EXCLUDED.enabled
            """, cancellation);
        return Results.Ok(new EmailPreferenceValue(request.Category, request.Enabled.Value));
    }
}

internal static class EmailPreferenceCategories
{
    public const string TrainingMilestones = "trainingMilestones";
    public const string TrainingReminders = "trainingReminders";
}

public sealed record EmailPreferenceRequest(string? Category, bool? Enabled);
public sealed record EmailPreferenceValue(string Category, bool Enabled);
public sealed record EmailPreferencesResponse(
    EmailPreferenceValue AccountSecurity,
    EmailPreferenceValue TrainingMilestones,
    EmailPreferenceValue TrainingReminders,
    EmailPreferenceValue CoreGrindNews);
