using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using System.Text.Json.Serialization;
using CoreGrind.Api.Activities;
using CoreGrind.Core.Profiles;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace CoreGrind.Api.Accounts;

internal sealed class UserAdministration
{
    private const int PageSize = 25;

    public static void Map(RouteGroupBuilder accounts)
    {
        var users = accounts.MapGroup("/users")
            .RequireAuthorization(policy => policy.RequireRole(Invitations.AdminRole));
        users.AddEndpointFilter((context, next) =>
        {
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            return next(context);
        });
        users.MapGet("", List);
        users.MapGet("/{id}", Details);
        users.MapGet("/{id}/avatar/{version:guid}", GetAvatar);
        users.MapPost("/{id}", Save);
        users.MapPost("/{id}/password-reset", SendReset).RequireRateLimiting("admin-password-reset");
        users.MapGet("/{id}/bluetooth-debug", BluetoothDebugRides);
        users.MapGet("/{id}/bluetooth-debug/{activityId:guid}", (string id, Guid activityId, HttpContext context,
            AccountDbContext db, CancellationToken ct) => BluetoothDebugExport.Download(context, db, id, activityId, ct));
    }

    private const int BluetoothDebugRideLimit = 100;

    // Rides with stored Bluetooth debug batches, newest upload first. Rides deleted since upload keep their
    // batches until cleanup, so they are listed without a name.
    private static async Task<IResult> BluetoothDebugRides(string id, AccountDbContext db,
        CancellationToken cancellation)
    {
        if (!await db.Users.AnyAsync(user => user.Id == id, cancellation)) return Missing();
        var rides = await db.ActivityBluetoothDebugBatches.AsNoTracking().Where(batch => batch.UserId == id)
            .GroupBy(batch => batch.ActivityId)
            .Select(group => new { ActivityId = group.Key, Batches = group.Count(),
                LastReceivedAtUtc = group.Max(batch => batch.ReceivedAtUtc) })
            .OrderByDescending(ride => ride.LastReceivedAtUtc).ThenBy(ride => ride.ActivityId)
            .Take(BluetoothDebugRideLimit).ToListAsync(cancellation);
        var ids = rides.Select(ride => ride.ActivityId).ToList();
        var activities = await db.Activities.AsNoTracking()
            .Where(activity => activity.UserId == id && ids.Contains(activity.Id))
            .Select(activity => new { activity.Id, activity.Name, activity.StartedAtUtc })
            .ToDictionaryAsync(activity => activity.Id, cancellation);
        return Results.Ok(new
        {
            rides = rides.Select(ride => activities.TryGetValue(ride.ActivityId, out var activity)
                ? new BluetoothDebugRide(ride.ActivityId, activity.Name, activity.StartedAtUtc, ride.Batches,
                    ride.LastReceivedAtUtc)
                : new BluetoothDebugRide(ride.ActivityId, null, null, ride.Batches, ride.LastReceivedAtUtc)),
        });
    }

    internal sealed record BluetoothDebugRide(Guid ActivityId, string? Name, DateTimeOffset? StartedAtUtc,
        int Batches, DateTimeOffset LastReceivedAtUtc);

    private static async Task<IResult> List(string? search, int? page, string? sort, AccountDbContext db,
        CancellationToken cancellation)
    {
        var number = page ?? 1;
        if (number < 1 || number > int.MaxValue / PageSize || search?.Length > 254 ||
            sort is not (null or "nameAsc" or "nameDesc" or "emailAsc" or "emailDesc" or
                "signInAsc" or "signInDesc" or "workoutAsc" or "workoutDesc"))
            return Results.Problem(statusCode: 400, title: "Invalid user search or page.");

        var query = Roster(db);
        var totalCount = await db.Users.CountAsync(cancellation);
        var matchingCount = totalCount;
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_");
            var pattern = $"%{term}%";
            query = query.Where(user => EF.Functions.ILike(user.Email, pattern, "\\") ||
                EF.Functions.ILike(user.FirstName + " " + user.LastName, pattern, "\\") ||
                EF.Functions.ILike(user.DisplayName, pattern, "\\"));
            matchingCount = await query.CountAsync(cancellation);
        }

        var ordered = sort switch
        {
            "nameAsc" => query.OrderBy(user => ((user.FirstName.Trim() + " " + user.LastName.Trim()).Trim() != ""
                ? (user.FirstName.Trim() + " " + user.LastName.Trim()).Trim()
                : user.DisplayName.Trim() != "" ? user.DisplayName.Trim() : user.Email).ToLower()),
            "nameDesc" => query.OrderByDescending(user => ((user.FirstName.Trim() + " " + user.LastName.Trim()).Trim() != ""
                ? (user.FirstName.Trim() + " " + user.LastName.Trim()).Trim()
                : user.DisplayName.Trim() != "" ? user.DisplayName.Trim() : user.Email).ToLower()),
            "emailAsc" => query.OrderBy(user => user.Email),
            "emailDesc" => query.OrderByDescending(user => user.Email),
            "signInAsc" => query.OrderBy(user => user.LastSignedInAtUtc == null).ThenBy(user => user.LastSignedInAtUtc),
            "signInDesc" => query.OrderBy(user => user.LastSignedInAtUtc == null).ThenByDescending(user => user.LastSignedInAtUtc),
            "workoutAsc" => query.OrderBy(user => db.Activities.Where(ride => ride.UserId == user.Id && ride.Status == "completed").Max(ride => (DateTimeOffset?)ride.EndedAtUtc) == null)
                .ThenBy(user => db.Activities.Where(ride => ride.UserId == user.Id && ride.Status == "completed").Max(ride => (DateTimeOffset?)ride.EndedAtUtc)),
            "workoutDesc" => query.OrderBy(user => db.Activities.Where(ride => ride.UserId == user.Id && ride.Status == "completed").Max(ride => (DateTimeOffset?)ride.EndedAtUtc) == null)
                .ThenByDescending(user => db.Activities.Where(ride => ride.UserId == user.Id && ride.Status == "completed").Max(ride => (DateTimeOffset?)ride.EndedAtUtc)),
            _ => query.OrderBy(user => user.Email),
        };
        var rows = await ordered.ThenBy(user => user.Id)
            .Skip((number - 1) * PageSize).Take(PageSize + 1).ToListAsync(cancellation);
        return Results.Ok(new
        {
            users = rows.Take(PageSize),
            hasNextPage = rows.Count > PageSize,
            totalCount,
            matchingCount,
            totalPages = Math.Max(1, (int)Math.Ceiling(matchingCount / (double)PageSize)),
        });
    }

    private static async Task<IResult> GetAvatar(string id, Guid version, HttpContext context,
        AccountDbContext db, CancellationToken cancellation)
    {
        var image = await db.ProfileAvatars.AsNoTracking()
            .Where(avatar => avatar.UserId == id && avatar.Version == version)
            .Select(avatar => avatar.Image).SingleOrDefaultAsync(cancellation);
        if (image is null) return Results.NotFound();
        context.Response.Headers.XContentTypeOptions = "nosniff";
        return Results.Bytes(image, "image/png");
    }

    private static async Task<IResult> Details(string id, AccountDbContext db, AccountLinkMailer mailer,
        CancellationToken cancellation)
    {
        var user = await Roster(db).SingleOrDefaultAsync(row => row.Id == id, cancellation);
        return user is null ? Missing() : Results.Ok(new { user, passwordResetAvailable = await mailer.IsAvailableAsync(cancellation) });
    }

    private static IQueryable<UserRow> Roster(AccountDbContext db) =>
        from user in db.Users.AsNoTracking()
        join profile in db.RiderProfiles on user.Id equals profile.UserId into profiles
        from profile in profiles.DefaultIfEmpty()
        join activity in db.AccountActivity on user.Id equals activity.UserId into accountActivity
        from activity in accountActivity.DefaultIfEmpty()
        select new UserRow
        {
            Id = user.Id,
            Email = user.Email ?? "",
            FirstName = profile == null ? "" : profile.Values.FirstName,
            LastName = profile == null ? "" : profile.Values.LastName,
            DisplayName = profile == null ? "" : profile.Values.DisplayName,
            ProfileRevision = profile == null ? 0 : profile.Revision,
            SetupComplete = profile != null && profile.CompletedAtUtc != null,
            AvatarVersion = db.ProfileAvatars.Where(avatar => avatar.UserId == user.Id)
                .Select(avatar => (Guid?)avatar.Version).FirstOrDefault(),
            LastSignedInAtUtc = activity == null ? null : activity.LastSignedInAtUtc,
            LastWorkout = db.Activities.Where(ride => ride.UserId == user.Id && ride.Status == "completed")
                .OrderByDescending(ride => ride.EndedAtUtc).ThenBy(ride => ride.Id)
                .Select(ride => new LastWorkout(ride.Name, ride.EndedAtUtc)).FirstOrDefault(),
        };

    private static async Task<IResult> Save(string id, UpdateUser request, HttpContext context,
        AccountDbContext db, UserManager<AccountUser> users, TimeProvider time, ILogger<UserAdministration> logger,
        CancellationToken cancellation)
    {
        var email = request.Email?.Trim();
        if (string.IsNullOrEmpty(email) || email.Length > 254 || email.Any(char.IsControl) ||
            !new EmailAddressAttribute().IsValid(email))
            return Results.Problem(statusCode: 400, title: "Enter a valid email address.");

        var user = await users.FindByIdAsync(id);
        if (user is null) return Missing();
        var profile = await db.RiderProfiles.SingleOrDefaultAsync(row => row.UserId == id, cancellation);
        if (request.ExpectedEmail != (user.Email ?? "") || request.ProfileRevision != (profile?.Revision ?? 0))
            return Changed();

        var namesRequired = profile?.CompletedAtUtc is not null;
        if (!ValidName(request.FirstName, namesRequired) || !ValidName(request.LastName, namesRequired) ||
            !ValidName(request.DisplayName, required: false))
            return Results.Problem(statusCode: 400, title: "Use names of up to 80 characters without control characters. Completed profiles require a first and last name.");

        var current = profile?.Values ?? new ProfileValues();
        var updated = current with
        {
            FirstName = request.FirstName!.Trim(),
            LastName = request.LastName!.Trim(),
            DisplayName = request.DisplayName!.Trim(),
        };
        var namesChanged = current != updated;
        var emailChanged = user.Email != email;
        var addressChanged = emailChanged && users.NormalizeEmail(user.Email) != users.NormalizeEmail(email);
        if (namesChanged)
        {
            if (profile is null)
            {
                profile = new RiderProfile { UserId = id };
                db.RiderProfiles.Add(profile);
            }
            profile.Values = updated;
            profile.Revision++;
            profile.UpdatedAtUtc = time.GetUtcNow();
        }

        try
        {
            if (emailChanged)
            {
                user.UserName = user.Email = email;
                if (addressChanged)
                {
                    user.EmailConfirmed = false;
                    user.EmailConfirmationRequired = false;
                }
                // Identity saves the tracked name and email changes together.
                var result = addressChanged ? await users.UpdateSecurityStampAsync(user) : await users.UpdateAsync(user);
                if (!result.Succeeded)
                {
                    if (result.Errors.Any(error => error.Code is "DuplicateEmail" or "DuplicateUserName"))
                        return EmailInUse();
                    if (result.Errors.Any(error => error.Code == "ConcurrencyFailure")) return Changed();
                    return Results.Problem(statusCode: 400, title: "This email address cannot be used to sign in.");
                }
            }
            else if (namesChanged) await db.SaveChangesAsync(cancellation);
        }
        catch (DbUpdateConcurrencyException) { return Changed(); }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: "23505" } postgres)
        {
            return postgres.ConstraintName is "EmailIndex" or "UserNameIndex" ? EmailInUse() : Changed();
        }

        var actor = context.User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (namesChanged || emailChanged)
            logger.LogInformation("Admin {AdminId} updated account {AccountId}. Names changed: {NamesChanged}. Email changed: {EmailChanged}.",
                actor, id, namesChanged, emailChanged);
        return Results.Ok(new { signInRequired = addressChanged && actor == id, profileRevision = profile?.Revision ?? 0 });
    }

    private static async Task<IResult> SendReset(string id, SendPasswordReset request, HttpContext context,
        UserManager<AccountUser> users, AccountLinkMailer mailer, ILogger<UserAdministration> logger,
        CancellationToken cancellation)
    {
        var user = await users.FindByIdAsync(id);
        if (user is null) return Missing();
        if (request.ExpectedEmail != (user.Email ?? "")) return Changed();

        var result = await mailer.SendLinkAsync(user, confirmation: false, context.RequestServices, cancellation);
        logger.LogInformation("Admin {AdminId} requested a password reset email for account {AccountId}. Result: {Result}.",
            context.User.FindFirstValue(ClaimTypes.NameIdentifier), id, result);
        return result switch
        {
            EmailSendResult.Accepted => Results.NoContent(),
            EmailSendResult.NotConfigured => Results.Problem(statusCode: 503,
                title: "Password reset email requires SMTP and a valid public site URL."),
            EmailSendResult.InvalidRecipient => Results.Problem(statusCode: 400,
                title: "Save a valid email address before sending a reset link."),
            EmailSendResult.TimedOut => Results.Problem(statusCode: 504,
                title: "The mail server did not respond in time. Check whether the email arrived before trying again."),
            _ => Results.Problem(statusCode: 502, title: "The mail server did not accept the reset email. Try again."),
        };
    }

    private static bool ValidName(string? value, bool required) =>
        value is not null && (ProfileRules.IsValidName(value) ||
            (!required && value.Length <= 80 && !value.Any(char.IsControl) && value.Trim().Length == 0));

    private static IResult Missing() => Results.Problem(statusCode: 404, title: "User not found.");
    private static IResult Changed() => Results.Problem(statusCode: 409,
        title: "This account changed since you opened it. Reload the details and try again.");
    private static IResult EmailInUse() => Results.Problem(statusCode: 409,
        title: "This email address is already in use.");

    private sealed class UserRow
    {
        public required string Id { get; init; }
        public required string Email { get; init; }
        public required string FirstName { get; init; }
        public required string LastName { get; init; }
        public required string DisplayName { get; init; }
        public int ProfileRevision { get; init; }
        public bool SetupComplete { get; init; }
        [JsonIgnore]
        public Guid? AvatarVersion { get; init; }
        public string? AvatarUrl => AvatarVersion is Guid version
            ? $"/api/v1/account/users/{Uri.EscapeDataString(Id)}/avatar/{version:D}" : null;
        public DateTimeOffset? LastSignedInAtUtc { get; init; }
        public LastWorkout? LastWorkout { get; init; }
    }
    private sealed record LastWorkout(string Name, DateTimeOffset EndedAtUtc);
    private sealed record UpdateUser(string? Email, string? FirstName, string? LastName, string? DisplayName,
        string? ExpectedEmail, int ProfileRevision);
    private sealed record SendPasswordReset(string? ExpectedEmail);
}
