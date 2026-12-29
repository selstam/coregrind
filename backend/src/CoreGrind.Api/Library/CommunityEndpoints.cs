using System.Text.Json;
using CoreGrind.Api.Plans;
using CoreGrind.Core.Profiles;
using CoreGrind.Core.Workouts;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace CoreGrind.Api.Library;

public static partial class LibraryEndpoints
{
    private static void MapCommunity(RouteGroupBuilder library)
    {
        library.MapGet("/community", ListCommunity);
        library.MapGet("/community/tags", CommunityTags);
        library.MapGet("/community/{id:guid}", GetCommunity);
        library.MapGet("/community/{id:guid}/avatar/{version:guid}", CommunityAvatar);
        library.MapPost("/community/{id:guid}/copy", CopyCommunity);
        library.MapPost("/{id:guid}/publish", Publish);
        library.MapPost("/{id:guid}/unpublish", Unpublish);
    }

    private static IQueryable<SharedWorkout> PublicWorkouts(AccountDbContext db) =>
        db.SharedWorkouts.AsNoTracking().Where(w => w.UnpublishedAtUtc == null);

    private static IQueryable<SharedWorkout> PublicWorkouts(AccountDbContext db, HubSource hub) =>
        PublicWorkouts(db).Where(w => w.HubSource == null || w.HubSource == hub.Key);

    private static IQueryable<CommunityListing> CommunityListingQuery(AccountDbContext db, HubSource hub) =>
        from workout in PublicWorkouts(db, hub)
        join original in db.LibraryEntries.AsNoTracking() on workout.OriginalId equals (Guid?)original.Id into originals
        from original in originals.DefaultIfEmpty()
        where workout.OriginalId == null || original.DeletedAtUtc == null
        join profile in db.RiderProfiles.AsNoTracking() on original.UserId equals profile.UserId into profiles
        from profile in profiles.DefaultIfEmpty()
        join avatar in db.ProfileAvatars.AsNoTracking() on original.UserId equals avatar.UserId into avatars
        from avatar in avatars.DefaultIfEmpty()
        let displayName = (profile.Values.DisplayName ?? "").Trim()
        let fullName = ((profile.Values.FirstName ?? "").Trim() + " " + (profile.Values.LastName ?? "").Trim()).Trim()
        let anonymous = profile.Values.AccountVisibility != null &&
            profile.Values.AccountVisibility != ProfileRules.PublicVisibility
        select new CommunityListing
        {
            Workout = workout,
            OwnerId = original.UserId,
            CreatorName = workout.OriginalId == null ? workout.Author ?? "CoreGrind" : anonymous ? "Anonymous rider" :
                displayName != "" ? displayName : fullName != "" ? fullName : "CoreGrind rider",
            AvatarVersion = anonymous ? null : (Guid?)avatar.Version,
            Anonymous = anonymous
        };

    private sealed class CommunityListing
    {
        public required SharedWorkout Workout { get; init; }
        public required string? OwnerId { get; init; }
        public required string CreatorName { get; init; }
        public Guid? AvatarVersion { get; init; }
        public bool Anonymous { get; init; }
    }

    private static object CommunityResponse(CommunityListing listing, string viewer, Guid? copyId = null, bool detail = false,
        int? latestVersion = null)
    {
        var w = listing.Workout;
        return new
        {
            id = w.PublicationId, revisionId = w.Id, w.Name, w.DurationSeconds, w.PublishedAtUtc,
            listing.CreatorName, listing.AvatarVersion, readOnly = w.OriginalId == null,
            ownedWorkoutId = detail && listing.OwnerId == viewer ? (Guid?)w.OriginalId : null,
            copyId,
            document = JsonSerializer.Deserialize<JsonElement>(w.DefinitionJson),
            hub = w.HubVersion is { } version
                ? new HubWorkoutInfo(version, latestVersion ?? (w.UnpublishedAtUtc == null ? (int?)version : null), w.Author ?? "",
                    "CC-BY-SA-4.0", w.Retracted)
                : null,
        };
    }

    private static IResult Unavailable() =>
        Results.Problem(statusCode: 404, title: "This workout is no longer available.");

    private static async Task<IResult> ListCommunity(HttpContext context, AccountDbContext db, HubSource hub,
        string? q, int? offset, string? tag, int? minSeconds, int? maxSeconds, string? sort, CancellationToken ct)
    {
        if (q?.Length > 160 || offset is < 0 or > 100000 || !BrowseOptionsValid(tag, minSeconds, maxSeconds, sort, true))
            return Results.Problem(statusCode: 400, title: "Invalid library filter.");
        string term;
        try { term = WorkoutRules.NormalizeName(q ?? ""); }
        catch (ArgumentException) { return Results.Problem(statusCode: 400, title: "Search contains invalid text."); }

        var query = CommunityListingQuery(db, hub);
        if (term.Length > 0) query = query.Where(w => w.Workout.NormalizedName.Contains(term) ||
            !w.Anonymous && w.CreatorName.ToUpper().Contains(term));
        if (minSeconds is not null) query = query.Where(w => w.Workout.DurationSeconds >= minSeconds);
        if (maxSeconds is not null) query = query.Where(w => w.Workout.DurationSeconds < maxSeconds);
        if (tag is not null)
        {
            var filter = JsonSerializer.Serialize(new { tags = new[] { tag } });
            query = query.Where(w => EF.Functions.JsonContains(w.Workout.DefinitionJson, filter));
        }
        var total = await query.CountAsync(ct);
        if (sort is "tssAsc" or "tssDesc" or "ifAsc" or "ifDesc")
        {
            var all = await query.ToListAsync(ct);
            var ftp = await db.RiderProfiles.AsNoTracking().Where(profile => profile.UserId == Owner(context))
                .Select(profile => profile.Values.FtpWatts).SingleOrDefaultAsync(ct);
            var metrics = all.Select(row => (Row: row, Values: EstimateCatalogMetrics(row.Workout.DefinitionJson, ftp))).ToList();
            IOrderedEnumerable<(CommunityListing Row, (double? Tss, double? If) Values)> metricOrder = sort switch
            {
                "tssDesc" => metrics.OrderBy(row => row.Values.Tss is null).ThenByDescending(row => row.Values.Tss),
                "ifAsc" => metrics.OrderBy(row => row.Values.If is null).ThenBy(row => row.Values.If),
                "ifDesc" => metrics.OrderBy(row => row.Values.If is null).ThenByDescending(row => row.Values.If),
                _ => metrics.OrderBy(row => row.Values.Tss is null).ThenBy(row => row.Values.Tss),
            };
            var pageRows = metricOrder.ThenBy(row => row.Row.Workout.PublicationId).Skip(offset ?? 0).Take(20)
                .Select(row => row.Row).ToList();
            return Results.Ok(new { items = pageRows.Select(w => CommunityResponse(w, Owner(context))), total, offset = offset ?? 0, pageSize = 20 });
        }
        var sorted = sort switch
        {
            "nameDesc" => query.OrderByDescending(w => w.Workout.NormalizedName),
            "durationAsc" => query.OrderBy(w => w.Workout.DurationSeconds),
            "durationDesc" => query.OrderByDescending(w => w.Workout.DurationSeconds),
            "recent" => query.OrderByDescending(w => w.Workout.PublishedAtUtc),
            _ => query.OrderBy(w => w.Workout.NormalizedName)
        };
        var rows = await sorted.ThenBy(w => w.Workout.PublicationId).Skip(offset ?? 0).Take(20).ToListAsync(ct);
        return Results.Ok(new { items = rows.Select(w => CommunityResponse(w, Owner(context))), total, offset = offset ?? 0, pageSize = 20 });
    }

    private static async Task<IResult> CommunityTags(AccountDbContext db, HubSource hub, CancellationToken ct)
    {
        var tags = await db.Database.SqlQuery<string>($"""
            SELECT DISTINCT tag.value COLLATE "C" AS "Value"
            FROM shared_workouts AS workout
            CROSS JOIN LATERAL jsonb_array_elements_text(workout.definition->'tags') AS tag(value)
            WHERE workout.unpublished_at_utc IS NULL
              AND (workout.hub_source IS NULL OR workout.hub_source = {hub.Key})
            ORDER BY "Value"
            """).ToListAsync(ct);
        return Results.Ok(tags);
    }

    private static async Task<IResult> GetCommunity(Guid id, int? version, HttpContext context, AccountDbContext db, HubSource hub,
        CancellationToken ct)
    {
        var listing = await CommunityListingQuery(db, hub).SingleOrDefaultAsync(w => w.Workout.PublicationId == id, ct);
        if (version is not null && (listing is null || listing.Workout.HubVersion != version))
        {
            // Older and retracted Hub revisions are not listed but stay readable for the calendar entries that pin them.
            var pinned = await db.SharedWorkouts.AsNoTracking().SingleOrDefaultAsync(w => w.HubSource == hub.Key &&
                w.PublicationId == id && w.HubVersion == version && w.HubEntryJson != null, ct);
            if (pinned is null) return Unavailable();
            return Results.Ok(CommunityResponse(new CommunityListing
            {
                Workout = pinned, OwnerId = null, CreatorName = pinned.Author ?? "CoreGrind",
            }, Owner(context), detail: true, latestVersion: listing?.Workout.HubVersion));
        }
        if (listing is null) return Unavailable();
        var copyId = await FindCopy(db, Owner(context), listing.Workout.Id, ct);
        return Results.Ok(CommunityResponse(listing, Owner(context), copyId?.Id, detail: true));
    }

    private static async Task<IResult> CommunityAvatar(Guid id, Guid version, HttpContext context, AccountDbContext db, HubSource hub,
        CancellationToken ct)
    {
        var image = await (
            from listing in CommunityListingQuery(db, hub)
            join avatar in db.ProfileAvatars on listing.OwnerId equals avatar.UserId
            where listing.Workout.PublicationId == id && !listing.Anonymous && avatar.Version == version
            select avatar.Image).SingleOrDefaultAsync(ct);
        if (image is null) return Results.NotFound();
        context.Response.Headers.XContentTypeOptions = "nosniff";
        return Results.Bytes(image, "image/png");
    }

    // Publication, copying, and recycling acquire the same original row lock before checking visibility.
    private static Task<List<Guid>> LockOriginal(AccountDbContext db, Guid id, CancellationToken ct) =>
        db.Database.SqlQuery<Guid>($"""SELECT id AS "Value" FROM library_entries WHERE id = {id} FOR UPDATE""").ToListAsync(ct);

    private static async Task<IResult> Publish(Guid id, RevisionRequest request, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var owner = Owner(context);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await LockOriginal(db, id, ct);
        var original = await db.LibraryEntries.AsNoTracking().SingleOrDefaultAsync(e =>
            e.Id == id && e.UserId == owner && e.Kind == "workout" && e.DeletedAtUtc == null, ct);
        if (original is null) return Results.NotFound();
        var last = await db.SharedWorkouts.Where(w => w.OriginalId == id)
            .OrderByDescending(w => w.PublishedAtUtc).ThenByDescending(w => w.Id).FirstOrDefaultAsync(ct);
        if (last is { UnpublishedAtUtc: null }) return Results.Ok(new { id = last.PublicationId });
        if (original.Revision != request.ExpectedRevision) return Conflict("The saved workout changed. Reopen the publish review.");
        var publicDefinition = original.DefinitionJson;
        if (WorkoutJson.Read(publicDefinition) is { CoreGrindFtpTest: not null } officialCopy)
            publicDefinition = WorkoutJson.Write(officialCopy with { CoreGrindFtpTest = null });
        if (last is not null && (last.DefinitionJson == publicDefinition ||
            JsonElement.DeepEquals(JsonSerializer.Deserialize<JsonElement>(last.DefinitionJson),
                JsonSerializer.Deserialize<JsonElement>(publicDefinition))))
        {
            last.UnpublishedAtUtc = null;
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return Results.Ok(new { id = last.PublicationId });
        }
        var workout = new SharedWorkout
        {
            OriginalId = id,
            PublicationId = last?.PublicationId ?? Guid.CreateVersion7(),
            Name = original.Name,
            NormalizedName = original.NormalizedName,
            DefinitionJson = publicDefinition,
            DurationSeconds = original.DurationSeconds,
            PublishedAtUtc = DateTimeOffset.UtcNow
        };
        db.SharedWorkouts.Add(workout);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return Results.Ok(new { id = workout.PublicationId });
    }

    private static async Task<IResult> Unpublish(Guid id, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var owner = Owner(context);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await LockOriginal(db, id, ct);
        if (!await db.LibraryEntries.AnyAsync(e => e.Id == id && e.UserId == owner && e.Kind == "workout", ct))
            return Results.NotFound();
        await RemovePublication(db, id, ct);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    private static async Task RemovePublication(AccountDbContext db, Guid originalId, CancellationToken ct)
    {
        var workout = await db.SharedWorkouts.SingleOrDefaultAsync(w => w.OriginalId == originalId && w.UnpublishedAtUtc == null, ct);
        if (workout is not null) workout.UnpublishedAtUtc = DateTimeOffset.UtcNow;
    }

    private static Task<LibraryEntry?> FindCopy(AccountDbContext db, string owner, Guid revisionId, CancellationToken ct) =>
        db.LibraryEntries.AsNoTracking().SingleOrDefaultAsync(e =>
            e.UserId == owner && e.CommunityRevisionId == revisionId && e.DeletedAtUtc == null, ct);

    private sealed record CommunityCopyRequest(Guid RevisionId);

    // A copy of a Hub workout keeps the Hub's training focus classification.
    private static string? HubFocus(string entryJson)
    {
        using var entry = JsonDocument.Parse(entryJson);
        return entry.RootElement.GetProperty("classification").GetProperty("trainingFocus").GetString();
    }

    private static async Task<IResult> CopyCommunity(Guid id, CommunityCopyRequest request, HttpContext context, AccountDbContext db,
        HubSource hub, CancellationToken ct)
    {
        var owner = Owner(context);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var workout = await PublicWorkouts(db, hub).SingleOrDefaultAsync(w => w.PublicationId == id, ct);
        if (workout is null) return Unavailable();
        if (workout.OriginalId is Guid originalId)
        {
            await LockOriginal(db, originalId, ct);
            if (!await db.LibraryEntries.AnyAsync(e => e.Id == originalId && e.DeletedAtUtc == null, ct))
                return Unavailable();
            workout = await PublicWorkouts(db, hub).SingleOrDefaultAsync(w => w.PublicationId == id, ct);
            if (workout is null) return Unavailable();
        }
        if (workout.Id != request.RevisionId)
            return Results.Problem(statusCode: 409, title: "This workout was republished. Review it again before copying.",
                extensions: new Dictionary<string, object?> { ["code"] = "publicationChanged" });
        if (await db.LibraryEntries.AnyAsync(e => e.Id == workout.OriginalId && e.UserId == owner, ct)) return Conflict("Open your workout in My Workouts.");
        var existing = await FindCopy(db, owner, workout.Id, ct);
        if (existing is not null) return Results.Ok(Response(existing));

        var now = DateTimeOffset.UtcNow;
        var document = WorkoutJson.Read(workout.DefinitionJson)!;
        if (workout.OriginalId is not null) document = document with { CoreGrindFtpTest = null };
        var copy = new LibraryEntry
        {
            UserId = owner, CommunityRevisionId = workout.Id, DurationSeconds = workout.DurationSeconds,
            CreatedAtUtc = now, UpdatedAtUtc = now,
            TrainingFocus = workout.HubEntryJson is null ? null : HubFocus(workout.HubEntryJson),
        };
        for (var attempt = 0; attempt < 8; attempt++)
        {
            copy.Name = await AvailableName(db, owner, "workout", workout.Name, "import", ct);
            copy.NormalizedName = WorkoutRules.NormalizeName(copy.Name);
            copy.DefinitionJson = WorkoutJson.Write(document with { Name = copy.Name });
            if (db.Entry(copy).State == EntityState.Detached) db.LibraryEntries.Add(copy);
            try
            {
                await db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);
                return Results.Created($"/api/v1/library/{copy.Id}", Response(copy));
            }
            catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: "23505" })
            {
                existing = await FindCopy(db, owner, workout.Id, ct);
                if (existing is not null) return Results.Ok(Response(existing));
            }
        }
        return Conflict("Names are changing in another window. Try saving a copy again.");
    }

    private static async Task<CommunitySource?> PublicSource(AccountDbContext db, HubSource hub, Guid? revisionId, CancellationToken ct) =>
        revisionId is null ? null : await (
            from source in db.SharedWorkouts.AsNoTracking()
            from current in PublicWorkouts(db, hub).Where(w => w.PublicationId == source.PublicationId && w.HubSource == source.HubSource)
            where source.Id == revisionId
            select new CommunitySource(current.PublicationId, current.Name)).SingleOrDefaultAsync(ct);

    private static bool BrowseOptionsValid(string? tag, int? minSeconds, int? maxSeconds, string? sort, bool community) =>
        (tag is null || (tag.Length <= WorkoutRules.MaximumTagCharacters && WorkoutRules.TrimText(tag).Length > 0 && !tag.Contains('\0'))) &&
        minSeconds is not < 0 && maxSeconds is not <= 0 &&
        (minSeconds is null || maxSeconds is null || minSeconds < maxSeconds) &&
        (sort is null or "nameAsc" or "nameDesc" or "durationAsc" or "durationDesc" or "tssAsc" or "tssDesc" or "ifAsc" or "ifDesc" || community && sort == "recent");
}

public sealed record CommunitySource(Guid Id, string Name);

/// <summary>Hub origin of a shared workout. LatestVersion is null when no revision is currently listed.</summary>
public sealed record HubWorkoutInfo(int Version, int? LatestVersion, string Author, string License, bool Retracted);
