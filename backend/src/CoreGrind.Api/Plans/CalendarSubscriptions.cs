using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using CoreGrind.Core.Plans;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using CoreGrind.Infrastructure.Plans;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Plans;

internal sealed record CalendarSubscriptionStatus(bool Enabled, string? Url);

internal static class CalendarSubscriptions
{
    public static async Task<IResult> Status(HttpContext context, AccountDbContext db, IDataProtectionProvider protection,
        PublicSiteOrigin site,
        CancellationToken cancellation)
    {
        var row = await db.CalendarSubscriptions.AsNoTracking().SingleOrDefaultAsync(
            item => item.UserId == CalendarSecurity.Owner(context), cancellation);
        if (row is null) return Results.Ok(new CalendarSubscriptionStatus(false, null));
        return Existing(protection, site, row);
    }

    private static IResult Existing(IDataProtectionProvider protection, PublicSiteOrigin site, CalendarSubscription row)
    {
        if (site.Address is null) return Results.Ok(new CalendarSubscriptionStatus(true, null));
        try { return Results.Ok(new CalendarSubscriptionStatus(true, BuildUrl(site.Address, Unprotect(protection, row)))); }
        catch (CryptographicException) { return Results.Ok(new CalendarSubscriptionStatus(true, null)); }
    }

    public static async Task<IResult> Enable(HttpContext context, AccountDbContext db, IDataProtectionProvider protection,
        PublicSiteOrigin site, TimeProvider time, CancellationToken cancellation)
    {
        if (site.Address is null) return Results.Problem(statusCode: 503, title: "The server's public URL is not configured.");
        var owner = CalendarSecurity.Owner(context);
        var existing = await db.CalendarSubscriptions.SingleOrDefaultAsync(item => item.UserId == owner, cancellation);
        if (existing is not null) return Existing(protection, site, existing);
        var now = time.GetUtcNow();
        var token = NewToken();
        var row = new CalendarSubscription
        {
            UserId = owner, TokenDigest = Digest(token), ProtectedToken = Protector(protection, owner).Protect(token),
            CreatedAtUtc = now, UpdatedAtUtc = now,
        };
        db.CalendarSubscriptions.Add(row);
        try { await db.SaveChangesAsync(cancellation); }
        catch (DbUpdateException) { return CalendarSecurity.Conflict(); }
        return Results.Ok(new CalendarSubscriptionStatus(true, BuildUrl(site.Address, token)));
    }

    public static async Task<IResult> Regenerate(HttpContext context, AccountDbContext db,
        IDataProtectionProvider protection, PublicSiteOrigin site, TimeProvider time, CancellationToken cancellation)
    {
        if (site.Address is null) return Results.Problem(statusCode: 503, title: "The server's public URL is not configured.");
        var owner = CalendarSecurity.Owner(context);
        var row = await db.CalendarSubscriptions.SingleOrDefaultAsync(item => item.UserId == owner, cancellation);
        if (row is null) return Results.NotFound();
        var token = NewToken();
        row.TokenDigest = Digest(token);
        row.ProtectedToken = Protector(protection, owner).Protect(token);
        row.UpdatedAtUtc = time.GetUtcNow();
        await db.SaveChangesAsync(cancellation);
        return Results.Ok(new CalendarSubscriptionStatus(true, BuildUrl(site.Address, token)));
    }

    public static async Task<IResult> Disable(HttpContext context, AccountDbContext db, CancellationToken cancellation)
    {
        var row = await db.CalendarSubscriptions.SingleOrDefaultAsync(
            item => item.UserId == CalendarSecurity.Owner(context), cancellation);
        if (row is not null)
        {
            db.CalendarSubscriptions.Remove(row);
            await db.SaveChangesAsync(cancellation);
        }
        return Results.Ok(new CalendarSubscriptionStatus(false, null));
    }

    public static async Task<IResult> Feed(string token, HttpContext context, AccountDbContext db,
        PublicSiteOrigin site, TimeProvider time, CancellationToken cancellation)
    {
        context.Response.Headers.CacheControl = "private, no-store, no-cache, max-age=0";
        context.Response.Headers.Pragma = "no-cache";
        context.Response.Headers["X-Content-Type-Options"] = "nosniff";
        if (context.RequestServices.GetRequiredService<IHostEnvironment>().IsProduction() && !context.Request.IsHttps)
            return Results.Problem(statusCode: 400, title: "Calendar subscriptions require HTTPS.");
        if (!TryDigest(token, out var digest)) return Results.NotFound();
        var row = await db.CalendarSubscriptions.AsNoTracking().SingleOrDefaultAsync(
            item => item.TokenDigest == digest, cancellation);
        if (row is null) return Results.NotFound();

        var entries = await TrainingCalendarEndpoints.ForOwner(db, row.UserId).AsNoTracking()
            .Where(item => item.Status != "cancelled" && item.Status != "skipped")
            .OrderBy(item => item.ScheduledDate).ThenBy(item => item.PlanId).ThenBy(item => item.Position).ThenBy(item => item.Id)
            .ToListAsync(cancellation);
        var selected = entries.Select(CalendarWorkouts.Selected).ToArray();
        var profiles = await CalendarWorkouts.Profiles(db, selected, cancellation);
        var plans = await db.ActivatedTrainingPlans.AsNoTracking().Where(item => item.UserId == row.UserId)
            .ToDictionaryAsync(item => item.Id, cancellation);
        if (site.Address is null) return Results.Problem(statusCode: 503, title: "The server's public URL is not configured.");
        var workouts = entries.Select((entry, index) =>
        {
            var workout = selected[index];
            var definition = workout.Definition ?? profiles.GetValueOrDefault(workout);
            var description = definition is { ValueKind: JsonValueKind.Object } &&
                definition.TryGetProperty("description", out var text) && text.ValueKind == JsonValueKind.String
                    ? text.GetString() : null;
            var plan = entry.PlanId is { } planId ? plans.GetValueOrDefault(planId) : null;
            int? planWeek = plan is null ? null : (entry.OriginalDate.DayNumber - plan.StartDate.DayNumber) / 7 + 1;
            return new ICalendarWorkout(entry.Id, entry.ScheduledDate, workout.Name, workout.DurationSeconds,
                workout.View.EstimatedTss, workout.IntensityFactor, description, workout.Focus,
                plan?.Name, planWeek, new Uri(site.Address, "/calendar?entry=" + entry.Id.ToString("D")).ToString(),
                entry.Revision);
        }).ToArray();
        var content = ICalendarFeed.Write(workouts, time.GetUtcNow());
        return Results.Text(content, "text/calendar; charset=utf-8", Encoding.UTF8);
    }

    private static string NewToken() => WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
    private static string Digest(string token) => Convert.ToHexString(SHA256.HashData(Encoding.ASCII.GetBytes(token))).ToLowerInvariant();
    private static bool TryDigest(string token, out string digest)
    {
        digest = "";
        if (token.Length != 43 || token.Any(character => !(char.IsAsciiLetterOrDigit(character) || character is '-' or '_'))) return false;
        digest = Digest(token);
        return true;
    }
    private static IDataProtector Protector(IDataProtectionProvider provider, string owner) =>
        provider.CreateProtector("CoreGrind.CalendarSubscription.v1", owner);
    private static string Unprotect(IDataProtectionProvider provider, CalendarSubscription row) =>
        Protector(provider, row.UserId).Unprotect(row.ProtectedToken);
    private static string BuildUrl(Uri origin, string token) =>
        new Uri(origin, "/api/v1/training-calendar/subscriptions/feed/" + token).ToString();
}
