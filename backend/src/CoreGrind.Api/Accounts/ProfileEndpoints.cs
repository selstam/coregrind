using System.Security.Claims;
using CoreGrind.Api.Social;
using CoreGrind.Core.Profiles;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.SignalR;
using Npgsql;

namespace CoreGrind.Api.Accounts;

public static class ProfileEndpoints
{
    public static void MapProfileEndpoints(this RouteGroupBuilder accounts)
    {
        accounts.MapGet("/countries", () => Results.Ok(CountryOptions.Countries)).RequireAuthorization();
        accounts.MapGet("/profile", async (HttpContext context, AccountDbContext db, CancellationToken cancellation) =>
        {
            var userId = context.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
            var profile = await db.RiderProfiles.AsNoTracking().SingleOrDefaultAsync(p => p.UserId == userId, cancellation);
            return Results.Ok(profile?.CompletedAtUtc is null
                ? new ProfileResponse(new ProfileValues
                {
                    FirstName = profile?.Values.FirstName ?? "",
                    LastName = profile?.Values.LastName ?? "",
                    DisplayName = profile?.Values.DisplayName ?? "",
                    FtpWatts = profile?.Values.FtpWatts,
                    FtpStatus = profile?.Values.FtpStatus ?? "unknown",
                    AccountVisibility = profile?.Values.AccountVisibility ?? ProfileRules.PublicVisibility,
                }, profile?.Revision ?? 0, ProfileRules.OnboardingVersion, null, null)
                : Response(profile));
        }).RequireAuthorization();
        accounts.MapPost("/profile", Save).RequireAuthorization();
    }

    private static async Task<IResult> Save(SaveProfileRequest request, HttpContext context,
        AccountDbContext db, LiveRideStore rides, IHubContext<LiveRideHub> hub,
        WelcomeMailer welcomeMailer, ILogger<RiderProfile> logger, CancellationToken cancellation)
    {
        var userId = context.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
        if (context.Request.Headers["X-CoreGrind-Owner"] != userId) return Conflict();
        if (request.Values is null || request.ExpectedRevision < 0)
            return Results.Problem(statusCode: 400, title: "Invalid profile.");
        var profile = await db.RiderProfiles.SingleOrDefaultAsync(p => p.UserId == userId, cancellation);
        if ((profile?.Revision ?? 0) != request.ExpectedRevision) return Conflict();
        var error = ProfileRules.Validate(request.Values, profile?.Values.FtpWatts);
        if (error is not null) return Results.Problem(statusCode: 400, title: error);
        var values = ProfileRules.Normalize(request.Values);
        if (profile?.CompletedAtUtc is null && !request.Complete)
            return Results.Problem(statusCode: 400, title: "Complete setup before saving your preferences.");
        var completingSetup = profile?.CompletedAtUtc is null;
        var previousVisibility = profile?.Values.AccountVisibility ?? ProfileRules.PublicVisibility;
        values = values with
        {
            ErgForTargets = values.ErgForTargets ?? profile?.Values.ErgForTargets ?? (completingSetup ? true : null),
            AutoPause = values.AutoPause ?? profile?.Values.AutoPause ?? (completingSetup ? false : null),
            ShowCheerAnimation = values.ShowCheerAnimation ?? profile?.Values.ShowCheerAnimation ?? true,
            IntervalChangeSounds = values.IntervalChangeSounds ?? profile?.Values.IntervalChangeSounds ?? true,
            WorkoutMessageSize = values.WorkoutMessageSize ?? profile?.Values.WorkoutMessageSize ??
                ProfileRules.DefaultWorkoutMessageSize,
            WorkoutMetricSize = values.WorkoutMetricSize ?? profile?.Values.WorkoutMetricSize ??
                ProfileRules.DefaultWorkoutMetricSize,
            ErgOffsetSeconds = values.ErgOffsetSeconds ?? profile?.Values.ErgOffsetSeconds ?? 0,
            BluetoothDebugEnabled = values.BluetoothDebugEnabled ?? profile?.Values.BluetoothDebugEnabled ?? false,
            AccountVisibility = values.AccountVisibility ?? previousVisibility,
        };
        if (profile is null)
        {
            profile = new RiderProfile { UserId = userId };
            db.RiderProfiles.Add(profile);
        }
        var now = DateTimeOffset.UtcNow;
        if (profile.Values.WeightKg != values.WeightKg || profile.Values.FtpWatts != values.FtpWatts ||
            profile.Values.FtpStatus != values.FtpStatus)
            db.MeasurementChanges.Add(new MeasurementChange
            {
                UserId = userId, EffectiveAtUtc = now,
                WeightKg = values.WeightKg, FtpWatts = values.FtpWatts, FtpStatus = values.FtpStatus,
            });
        profile.Values = values;
        profile.Revision++;
        profile.UpdatedAtUtc = now;
        profile.OnboardingVersion = ProfileRules.OnboardingVersion;
        if (request.Complete) profile.CompletedAtUtc ??= now;
        var changingVisibility = previousVisibility != values.AccountVisibility;
        if (changingVisibility) await rides.VisibilityGate.WaitAsync(cancellation);
        try
        {
            await db.SaveChangesAsync(changingVisibility ? CancellationToken.None : cancellation);
            if (changingVisibility)
            {
                var withdrawn = rides.Withdraw(userId);
                try
                {
                    await LiveRideHub.NotifyWithdrawals(hub, withdrawn);
                }
                catch (Exception exception)
                {
                    logger.LogWarning(exception, "Live ride withdrawal notification failed.");
                }
            }
        }
        catch (DbUpdateConcurrencyException) { return Conflict(); }
        catch (DbUpdateException exception) when (exception.InnerException is PostgresException { SqlState: "23505" })
        {
            return Conflict();
        }
        finally
        {
            if (changingVisibility) rides.VisibilityGate.Release();
        }
        if (completingSetup && request.Complete) welcomeMailer.TryQueue(userId);
        return Results.Ok(Response(profile));
    }

    private static ProfileResponse Response(RiderProfile profile) => new(profile.Values, profile.Revision,
        profile.OnboardingVersion, profile.CompletedAtUtc, profile.UpdatedAtUtc);
    private static IResult Conflict() => Results.Problem(statusCode: 409,
        title: "Your profile changed in another window. Reload the saved profile before saving again.");
}

public sealed record ProfileResponse(ProfileValues Values, int Revision, int OnboardingVersion,
    DateTimeOffset? CompletedAtUtc, DateTimeOffset? UpdatedAtUtc);
public sealed record SaveProfileRequest(int ExpectedRevision, bool Complete, ProfileValues? Values);
