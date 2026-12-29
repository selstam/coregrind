using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using CoreGrind.Api.Plans;
using CoreGrind.Core.Workouts;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace CoreGrind.Api.Library;

public static partial class LibraryEndpoints
{
    public static void MapLibraryEndpoints(this WebApplication app)
    {
        var library = app.MapGroup("/api/v1/library").RequireAuthorization().WithTags("Library");
        library.AddEndpointFilter(async (context, next) =>
        {
            if (!HttpMethods.IsGet(context.HttpContext.Request.Method))
            {
                try { await context.HttpContext.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(context.HttpContext); }
                catch (AntiforgeryValidationException) { return Results.Problem(statusCode: 400, title: "Security check failed. Refresh and try again."); }
                if (context.HttpContext.Request.Headers["X-CoreGrind-Owner"] != Owner(context.HttpContext))
                    return Results.Problem(statusCode: 409, title: "The signed-in account changed. Return to the original account before saving this work.");
            }
            return await next(context);
        });
        MapCommunity(library);
        library.MapGet("/", List);
        library.MapGet("/recent-workouts", RecentWorkouts);
        library.MapGet("/name", SuggestName);
        library.MapGet("/tags", ListTags);
        library.MapGet("/import-duplicate", CheckImportDuplicate);
        library.MapGet("/{id:guid}", async (Guid id, HttpContext context, AccountDbContext db, HubSource hub, CancellationToken ct) =>
        {
            var user = Owner(context);
            var entry = await db.LibraryEntries.AsNoTracking().SingleOrDefaultAsync(e => e.Id == id && e.UserId == user && e.DeletedAtUtc == null, ct);
            if (entry is null) return Results.NotFound();
            var publication = await PublicWorkouts(db).Where(w => w.OriginalId == id)
                .Select(w => (Guid?)w.PublicationId).SingleOrDefaultAsync(ct);
            return Results.Ok(Response(entry, publication, await PublicSource(db, hub, entry.CommunityRevisionId, ct)));
        });
        library.MapPost("/save", Save);
        library.MapPost("/{id:guid}/delete", Delete);
        library.MapPost("/{id:guid}/restore", Restore);
    }

    private static string Owner(HttpContext c) => c.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
    private static Task<bool> ImportExists(AccountDbContext db, string owner, string hash, CancellationToken ct) =>
        db.LibraryEntries.AnyAsync(entry => entry.UserId == owner && entry.ImportFileHash == hash, ct);

    private static async Task<IResult> CheckImportDuplicate(string hash, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        if (!ImportHash().IsMatch(hash)) return InvalidImportHash();
        return await ImportExists(db, Owner(context), hash, ct) ? DuplicateImport() : Results.NoContent();
    }

    private static IResult InvalidImportHash() => Results.Problem(statusCode: 400, title: "Invalid import file hash.");
    private static IResult DuplicateImport() => Results.Problem(statusCode: 409,
        title: "This exact file has already been imported into your account. Check your library or recycle bin.",
        extensions: new Dictionary<string, object?> { ["code"] = "duplicateImport" });
    internal static LibraryResponse Response(LibraryEntry e, Guid? publicationId = null, CommunitySource? source = null) => new(e.Id, e.Kind, e.Name, e.Revision,
        e.DurationSeconds, e.CreatedAtUtc, e.UpdatedAtUtc, e.DeletedAtUtc, JsonSerializer.Deserialize<JsonElement>(e.DefinitionJson), publicationId, source,
        e.TrainingFocus);
    private static IResult Conflict(string message = "This item changed in another window. Keep your draft and reload the saved item before saving again.") =>
        Results.Problem(statusCode: 409, title: message);

    private static async Task<IResult> RecentWorkouts(HttpContext context, AccountDbContext db, HubSource hub,
        CancellationToken ct)
    {
        var owner = Owner(context);
        var rows = await db.Database.SqlQuery<RecentWorkoutRow>($"""
            SELECT DISTINCT ON (used."Id") used."Id", used."Name", used."DurationSeconds", used."DefinitionJson",
                   used."LastUsedAtUtc", used."HubVersion"
            FROM (
              SELECT entry.id AS "Id", entry.name AS "Name", entry.duration_seconds AS "DurationSeconds",
                     entry.definition::text AS "DefinitionJson", ride.ended_at_utc AS "LastUsedAtUtc",
                     NULL::integer AS "HubVersion"
              FROM activities AS ride
              JOIN library_entries AS entry
                ON entry.user_id = ride.user_id
               AND entry.id = (ride.recording -> 'snapshot' ->> 'workoutId')::uuid
              WHERE ride.user_id = {owner} AND ride.active_seconds > 0
                AND ride.status IN ('completed', 'endedEarly')
                AND entry.kind = 'workout' AND entry.deleted_at_utc IS NULL
              UNION ALL
              SELECT workout.publication_id, workout.name, workout.duration_seconds, workout.definition::text,
                     ride.ended_at_utc, workout.hub_version
              FROM activities AS ride
              JOIN shared_workouts AS workout
                ON workout.hub_source = {hub.Key}
               AND workout.publication_id = (ride.recording -> 'snapshot' ->> 'hubWorkoutId')::uuid
               AND workout.hub_version = (ride.recording -> 'snapshot' ->> 'workoutRevision')::integer
              WHERE ride.user_id = {owner} AND ride.active_seconds > 0
                AND ride.status IN ('completed', 'endedEarly')
                AND workout.hub_entry IS NOT NULL AND NOT workout.retracted
            ) AS used
            ORDER BY used."Id", used."LastUsedAtUtc" DESC
            """).ToListAsync(ct);
        var entries = rows.OrderByDescending(row => row.LastUsedAtUtc).ThenBy(row => row.Id).Take(3).ToList();
        return Results.Ok(entries.Select(e => new
        {
            e.Id, e.Name, e.DurationSeconds, e.LastUsedAtUtc, e.HubVersion,
            Document = JsonSerializer.Deserialize<JsonElement>(e.DefinitionJson)
        }));
    }

    private sealed record RecentWorkoutRow(Guid Id, string Name, double DurationSeconds,
        string DefinitionJson, DateTimeOffset LastUsedAtUtc, int? HubVersion);

    private static async Task<IResult> List(HttpContext context, AccountDbContext db,
        string? kind, string? q, bool? deleted, int? offset, string? tag, int? minSeconds, int? maxSeconds, string? sort, CancellationToken ct)
    {
        if (kind is not (null or "workout" or "block") || q?.Length > 160 || offset is < 0 or > 100000)
            return Results.Problem(statusCode: 400, title: "Invalid library filter.");
        if (!BrowseOptionsValid(tag, minSeconds, maxSeconds, sort, false) || (kind != "workout" || deleted == true) &&
            (tag is not null || minSeconds is not null || maxSeconds is not null || sort is not null))
            return Results.Problem(statusCode: 400, title: "Invalid workout tag filter.");
        string term;
        try { term = WorkoutRules.NormalizeName(q ?? ""); }
        catch (ArgumentException) { return Results.Problem(statusCode: 400, title: "Search contains invalid text."); }
        var user = Owner(context);
        var query = db.LibraryEntries.AsNoTracking().Where(e => e.UserId == user && (deleted == true ? e.DeletedAtUtc != null : e.DeletedAtUtc == null));
        if (kind is not null) query = query.Where(e => e.Kind == kind);
        if (term.Length > 0) query = query.Where(e => e.NormalizedName.Contains(term));
        if (tag is not null)
        {
            var filter = JsonSerializer.Serialize(new { tags = new[] { tag } });
            query = query.Where(e => EF.Functions.JsonContains(e.DefinitionJson, filter));
        }
        if (minSeconds is not null) query = query.Where(e => e.DurationSeconds >= minSeconds);
        if (maxSeconds is not null) query = query.Where(e => e.DurationSeconds < maxSeconds);
        var total = await query.CountAsync(ct);
        if (sort is "tssAsc" or "tssDesc" or "ifAsc" or "ifDesc")
        {
            var all = await query.ToListAsync(ct);
            var ftp = await db.RiderProfiles.AsNoTracking().Where(profile => profile.UserId == user)
                .Select(profile => profile.Values.FtpWatts).SingleOrDefaultAsync(ct);
            var metrics = all.Select(entry => (Entry: entry, Metrics: EstimateCatalogMetrics(entry.DefinitionJson, ftp))).ToList();
            IOrderedEnumerable<(LibraryEntry Entry, (double? Tss, double? If) Metrics)> metricOrder = sort switch
            {
                "tssDesc" => metrics.OrderBy(row => row.Metrics.Tss is null).ThenByDescending(row => row.Metrics.Tss),
                "ifAsc" => metrics.OrderBy(row => row.Metrics.If is null).ThenBy(row => row.Metrics.If),
                "ifDesc" => metrics.OrderBy(row => row.Metrics.If is null).ThenByDescending(row => row.Metrics.If),
                _ => metrics.OrderBy(row => row.Metrics.Tss is null).ThenBy(row => row.Metrics.Tss),
            };
            var pageRows = metricOrder.ThenBy(row => row.Entry.Id).Skip(offset ?? 0).Take(20)
                .Select(row => row.Entry).ToList();
            var metricIds = pageRows.Select(e => e.Id).ToArray();
            var metricPublications = kind == "workout" && deleted != true
                ? await PublicWorkouts(db).Where(w => w.OriginalId.HasValue && metricIds.Contains(w.OriginalId.Value))
                    .ToDictionaryAsync(w => w.OriginalId!.Value, w => w.PublicationId, ct)
                : new Dictionary<Guid, Guid>();
            return Results.Ok(new { items = pageRows.Select(e => Response(e,
                metricPublications.TryGetValue(e.Id, out var publication) ? publication : null)), total, offset = offset ?? 0, pageSize = 20 });
        }
        var sorted = sort switch
        {
            "nameDesc" => query.OrderByDescending(e => e.NormalizedName),
            "durationAsc" => query.OrderBy(e => e.DurationSeconds),
            "durationDesc" => query.OrderByDescending(e => e.DurationSeconds),
            _ => query.OrderBy(e => e.NormalizedName)
        };
        var entries = await sorted.ThenBy(e => e.Id).Skip(offset ?? 0).Take(20).ToListAsync(ct);
        var ids = entries.Select(e => e.Id).ToArray();
        var published = kind == "workout" && deleted != true
            ? await PublicWorkouts(db).Where(w => w.OriginalId.HasValue && ids.Contains(w.OriginalId.Value)).ToDictionaryAsync(w => w.OriginalId!.Value, w => w.PublicationId, ct)
            : new Dictionary<Guid, Guid>();
        return Results.Ok(new { items = entries.Select(e => Response(e, published.TryGetValue(e.Id, out var publication) ? publication : null)),
            total, offset = offset ?? 0, pageSize = 20 });
    }

    private static (double? Tss, double? If) EstimateCatalogMetrics(string json, double? ftp)
    {
        try
        {
            var document = WorkoutJson.Read(json);
            if (document is null) return (null, null);
            var estimate = WorkoutCatalogMetrics.Estimate(WorkoutCompiler.Compile(document), ftp);
            return (estimate.TrainingStressScore, estimate.IntensityFactor);
        }
        catch (ArgumentException) { return (null, null); }
        catch (System.Text.Json.JsonException) { return (null, null); }
    }

    private static async Task<IResult> ListTags(HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var tags = await db.Database.SqlQuery<string>($"""
            SELECT DISTINCT tag.value COLLATE "C" AS "Value"
            FROM library_entries AS entry
            CROSS JOIN LATERAL jsonb_array_elements_text(entry.definition->'tags') AS tag(value)
            WHERE entry.user_id = {Owner(context)} AND entry.kind = 'workout' AND entry.deleted_at_utc IS NULL
            ORDER BY "Value"
            """).ToListAsync(ct);
        return Results.Ok(tags);
    }

    private static async Task<IResult> SuggestName(HttpContext context, AccountDbContext db,
        string? kind, string? name, string? style, CancellationToken ct)
    {
        if (kind is not ("workout" or "block") || string.IsNullOrWhiteSpace(name) || name.Length > 160 || style is not (null or "import" or "copy"))
            return Results.Problem(statusCode: 400, title: "Invalid name request.");
        try
        {
            var baseName = WorkoutRules.TrimText(name).Normalize(NormalizationForm.FormC);
            if (baseName.Length is 0 or > 160) return Results.Problem(statusCode: 400, title: "Use a name of at most 160 normalized characters.");
            if (style == "copy") baseName = Fit(baseName, " (copy)");
            return Results.Ok(new { name = await AvailableName(db, Owner(context), kind, baseName, "import", ct) });
        }
        catch (ArgumentException) { return Results.Problem(statusCode: 400, title: "Name contains invalid text."); }
    }

    private static async Task<IResult> Save(SaveLibraryRequest request, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        if (request.ExpectedRevision < 0 || (request.AllocateName && request.Id is not null) || request.Document.ValueKind != JsonValueKind.Object)
            return Results.Problem(statusCode: 400, title: "Invalid save request.");
        var hash = request.ImportFileHash;
        if (hash is not null && (request.Id is not null || !ImportHash().IsMatch(hash)))
            return InvalidImportHash();
        var user = Owner(context);
        if (hash is not null && await ImportExists(db, user, hash, ct)) return DuplicateImport();
        WorkoutDocument? document;
        try
        {
            var json = request.Document.GetRawText();
            if (Encoding.UTF8.GetByteCount(json) > WorkoutJson.MaximumBytes)
                return Results.Problem(statusCode: 413, title: "Workout documents must be at most 256 KiB.");
            document = WorkoutJson.Read(json);
        }
        catch (JsonException) { return Results.Problem(statusCode: 400, title: "Invalid native document. Check property names, types and structure."); }
        if (document is null) return Results.Problem(statusCode: 400, title: "A workout or block document is required.");
        if (request.TrainingFocus is { } focus &&
            (document.DocumentType != "workout" || !WorkoutFocus.IsSupported(focus)))
            return Results.Problem(statusCode: 400, title: "Choose a supported training focus for a workout.");
        document = document with { CoreGrindFtpTest = null };
        var issues = WorkoutRules.Validate(document);
        if (issues.Any(i => i.Severity == "error")) return Results.BadRequest(new { title = "Correct the highlighted document errors before saving.", issues });
        document = document with { Name = WorkoutRules.TrimText(document.Name!).Normalize(NormalizationForm.FormC) };
        var entry = request.Id is null ? null : await db.LibraryEntries.SingleOrDefaultAsync(e => e.Id == request.Id && e.UserId == user && e.DeletedAtUtc == null, ct);
        if (request.Id is not null && entry is null) return Results.NotFound();
        if ((entry?.Revision ?? 0) != request.ExpectedRevision) return Conflict();
        if (entry is not null && entry.Kind != document.DocumentType) return Results.Problem(statusCode: 400, title: "An item's library kind cannot change.");
        if (entry?.CommunityRevisionId is Guid sourceId)
        {
            var official = await db.SharedWorkouts.AsNoTracking().SingleOrDefaultAsync(
                w => w.Id == sourceId && w.OriginalId == null, ct);
            if (official is not null)
            {
                var template = WorkoutJson.Read(official.DefinitionJson)!;
                if (OfficialFtpTest.Matches(template, document))
                    document = document with { CoreGrindFtpTest = template.CoreGrindFtpTest };
            }
        }
        var now = DateTimeOffset.UtcNow;
        var isNew = entry is null;
        entry ??= new LibraryEntry { UserId = user, Kind = document.DocumentType!, CreatedAtUtc = now, ImportFileHash = hash };
        entry.Revision = request.ExpectedRevision + 1;
        entry.UpdatedAtUtc = now;
        var compiled = WorkoutCompiler.Compile(document);
        entry.DurationSeconds = compiled.DurationSeconds;
        if (request.HasTrainingFocus) entry.TrainingFocus = request.TrainingFocus;
        entry.IntensityFactor = entry.Kind == "workout" ? WorkoutCatalogMetrics.IntensityFactor(compiled) : null;
        for (var attempt = 0; attempt < 8; attempt++)
        {
            var name = request.AllocateName ? await AvailableName(db, user, entry.Kind, document.Name!, "import", ct) : document.Name!;
            entry.Name = name; entry.NormalizedName = WorkoutRules.NormalizeName(name);
            entry.DefinitionJson = WorkoutJson.Write(document with { Name = name });
            if (isNew && db.Entry(entry).State == EntityState.Detached) db.LibraryEntries.Add(entry);
            try { await db.SaveChangesAsync(ct); return Results.Ok(Response(entry)); }
            catch (DbUpdateConcurrencyException) { return Conflict(); }
            catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: "23505" })
            {
                if (hash is not null && await ImportExists(db, user, hash, ct)) return DuplicateImport();
                if (!request.AllocateName) return Conflict("That name is already in use in this library. Choose another name.");
            }
        }
        return Conflict("Names are changing in another window. Try importing again.");
    }

    private static async Task<IResult> Delete(Guid id, RevisionRequest request, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var user = Owner(context);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await LockOriginal(db, id, ct);
        var entry = await db.LibraryEntries.SingleOrDefaultAsync(e => e.Id == id && e.UserId == user && e.DeletedAtUtc == null, ct);
        if (entry is null) return Results.NotFound();
        if (entry.Revision != request.ExpectedRevision) return Conflict();
        entry.DeletedAtUtc = entry.UpdatedAtUtc = DateTimeOffset.UtcNow; entry.Revision++;
        await RemovePublication(db, id, ct);
        try
        {
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return Results.NoContent();
        }
        catch (DbUpdateConcurrencyException) { return Conflict(); }
    }

    private static async Task<IResult> Restore(Guid id, RevisionRequest request, HttpContext context, AccountDbContext db, CancellationToken ct)
    {
        var user = Owner(context);
        var entry = await db.LibraryEntries.SingleOrDefaultAsync(e => e.Id == id && e.UserId == user && e.DeletedAtUtc != null, ct);
        if (entry is null) return Results.NotFound();
        if (entry.Revision != request.ExpectedRevision) return Conflict();
        if (entry.CommunityRevisionId is Guid revisionId && await FindCopy(db, user, revisionId, ct) is not null)
            return Conflict("An active copy of this revision already exists. Move it to the recycle bin before restoring this one.");
        var originalName = entry.Name;
        entry.DeletedAtUtc = null; entry.UpdatedAtUtc = DateTimeOffset.UtcNow; entry.Revision++;
        for (var attempt = 0; attempt < 8; attempt++)
        {
            entry.Name = await AvailableName(db, user, entry.Kind, originalName, "restore", ct);
            entry.NormalizedName = WorkoutRules.NormalizeName(entry.Name);
            entry.DefinitionJson = WorkoutJson.Write(WorkoutJson.Read(entry.DefinitionJson)! with { Name = entry.Name });
            try { await db.SaveChangesAsync(ct); return Results.Ok(Response(entry)); }
            catch (DbUpdateConcurrencyException) { return Conflict(); }
            catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: "23505" })
            {
                if (entry.CommunityRevisionId is Guid source && await FindCopy(db, user, source, ct) is not null)
                    return Conflict("An active copy of this revision already exists. Move it to the recycle bin before restoring this one.");
            }
        }
        return Conflict("Names are changing in another window. Try restoring again.");
    }

    private static async Task<string> AvailableName(AccountDbContext db, string user, string kind, string original, string style, CancellationToken ct)
    {
        var baseName = style == "restore" ? RestoredSuffix().Replace(original, "") : original;
        for (var suffix = 0; suffix <= 10000; suffix++)
        {
            var candidate = suffix == 0 ? original : style == "restore"
                ? Fit(baseName, suffix == 1 ? " (restored)" : $" (restored) #{suffix - 1}") : Fit(original, $" #{suffix}");
            var normalized = WorkoutRules.NormalizeName(candidate);
            if (!await db.LibraryEntries.AnyAsync(e => e.UserId == user && e.Kind == kind && e.DeletedAtUtc == null && e.NormalizedName == normalized, ct)) return candidate;
        }
        throw new InvalidOperationException("No available library name.");
    }

    private static string Fit(string name, string suffix)
    {
        var length = Math.Min(name.Length, 160 - suffix.Length);
        if (length > 0 && char.IsHighSurrogate(name[length - 1])) length--;
        return name[..length].TrimEnd() + suffix;
    }
    [GeneratedRegex(@" \(restored\)( #\d+)?$", RegexOptions.CultureInvariant)]
    private static partial Regex RestoredSuffix();
    [GeneratedRegex(@"\A[0-9a-f]{64}\z", RegexOptions.CultureInvariant)]
    private static partial Regex ImportHash();
}

public sealed record SaveLibraryRequest(Guid? Id, long ExpectedRevision, JsonElement Document, bool AllocateName = false,
    string? ImportFileHash = null)
{
    public string? TrainingFocus
    {
        get;
        init
        {
            field = value;
            HasTrainingFocus = true;
        }
    }

    [JsonIgnore]
    public bool HasTrainingFocus { get; private set; }
}
public sealed record RevisionRequest(long ExpectedRevision);
public sealed record LibraryResponse(Guid Id, string Kind, string Name, long Revision, double DurationSeconds,
    DateTimeOffset CreatedAtUtc, DateTimeOffset UpdatedAtUtc, DateTimeOffset? DeletedAtUtc, JsonElement Document,
    Guid? PublicationId, CommunitySource? Source, string? TrainingFocus = null);
