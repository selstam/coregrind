using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using CoreGrind.Core.Workouts;

namespace CoreGrind.Core.Plans;

public readonly record struct HubRevisionKey(Guid Id, int Version);

public sealed record ValidatedHubWorkout(HubRevisionKey Key, string ContentHash, string EntryJson);

public sealed record ValidatedHubPlan(string Name, string ContentHash, string EntryJson,
    IReadOnlyList<ValidatedHubWorkout> Workouts);

public sealed record AuthoredPlanSession(Guid Id, int DayOffset, HubRevisionKey Workout);
public sealed record AuthoredPlanSchedule(string?[] WeekFocuses, IReadOnlyList<AuthoredPlanSession> Sessions);

public sealed class HubPlanValidationException(string message) : JsonException(message);

/// <summary>Validates Hub catalog v1 exact plan exports before they can enter the local library.</summary>
public static partial class HubPlanExport
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
        NumberHandling = JsonNumberHandling.Strict,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
    };

    [GeneratedRegex(@"\A[a-z][A-Za-z0-9]{0,31}\z", RegexOptions.CultureInvariant)]
    private static partial Regex Term();

    private sealed record Export(int CatalogSchemaVersion, string? Type, JsonElement Plan, JsonElement[]? Workouts);
    private sealed record PlanEntry(int CatalogSchemaVersion, string? Type, Guid Id, int Version, string? Status,
        Attribution? Attribution, string? ContentHash, DateTimeOffset? PublishedAt, JsonElement Plan);
    private sealed record WorkoutEntry(int CatalogSchemaVersion, string? Type, Guid Id, int Version, string? Status,
        Classification? Classification, Metrics? Metrics, Attribution? Attribution, string? ContentHash,
        DateTimeOffset? PublishedAt, JsonElement Definition);
    private sealed record Attribution(string? Author, string? License);
    private sealed record Classification(string? TrainingFocus, string? Difficulty);
    private sealed record Metrics([property: JsonRequired] double DurationSeconds,
        [property: JsonRequired] double? IntensityFactor, [property: JsonRequired] double? EstimatedTss);
    private sealed record Plan(int SchemaVersion, string? Name, string? Description, string[]? Requires,
        Block?[]? Blocks, Dictionary<string, JsonElement>? Extensions);
    private sealed record Block(string? Phase, string? Name, Week?[]? Weeks, Dictionary<string, JsonElement>? Extensions);
    private sealed record Week(string? Note, string? Focus, Session?[]? Sessions, Dictionary<string, JsonElement>? Extensions);
    private sealed record Session([property: JsonRequired] Guid SessionId, int DayOfWeek, Reference? Workout, string? Note,
        Dictionary<string, JsonElement>? Extensions);
    private sealed record Reference(Guid Id, int Version);

    // The local library only stores entries after they pass Read.
    public static AuthoredPlanSchedule ReadSchedule(string entryJson)
    {
        var entry = JsonSerializer.Deserialize<PlanEntry>(entryJson, Options)!;
        var plan = entry.Plan.Deserialize<Plan>(Options)!;
        var weeks = plan.Blocks!.SelectMany(block => block!.Weeks!).ToArray();
        var sessions = weeks.SelectMany((week, index) => week!.Sessions!.Select(session =>
            new AuthoredPlanSession(session!.SessionId, index * 7 + session.DayOfWeek - 1,
                new HubRevisionKey(session.Workout!.Id, session.Workout.Version)))).ToArray();
        return new(weeks.Select(week => week!.Focus).ToArray(), sessions);
    }

    public static ValidatedHubPlan Read(ReadOnlyMemory<byte> body, HubRevisionKey requested)
    {
        using var json = JsonDocument.Parse(body, new JsonDocumentOptions { MaxDepth = 32 });
        CheckJson(json.RootElement, allowNull: false);
        var export = json.RootElement.Deserialize<Export>(Options);
        if (export is not { CatalogSchemaVersion: 1, Type: "planExport", Workouts.Length: <= 1000 } ||
            export.Plan.ValueKind != JsonValueKind.Object)
            throw new HubPlanValidationException("Use a complete Hub catalog v1 plan export.");

        var entry = export.Plan.Deserialize<PlanEntry>(Options);
        if (entry is not { CatalogSchemaVersion: 1, Type: "plan", Status: "current" or "superseded" } ||
            new HubRevisionKey(entry.Id, entry.Version) != requested || !HasAttribution(entry.Attribution) ||
            entry.Plan.ValueKind != JsonValueKind.Object || entry.ContentHash != PlanHash(entry.Plan))
            throw new HubPlanValidationException("The plan revision or its content hash does not match the export.");

        var plan = entry.Plan.Deserialize<Plan>(Options);
        if (plan is not { SchemaVersion: 1, Name: { Length: >= 1 and <= 160 }, Blocks.Length: >= 1 and <= 52 } ||
            !Text(plan.Name, 160, required: true) || !Text(plan.Description, 8000) || !Extensions(plan.Extensions))
            throw new HubPlanValidationException("The plan does not match the supported plan v1 format.");
        if (plan.Requires is { Length: > 0 })
            throw new HubPlanValidationException("The plan requires a capability this CoreGrind version does not support.");

        var required = References(plan.Blocks);
        var included = new HashSet<HubRevisionKey>();
        var workouts = new List<ValidatedHubWorkout>(export.Workouts.Length);
        foreach (var workoutEntry in export.Workouts)
        {
            var workout = ReadWorkout(workoutEntry);
            if (!required.Contains(workout.Key) || !included.Add(workout.Key))
                throw new HubPlanValidationException("The export contains a duplicate or unreferenced workout revision.");
            workouts.Add(workout);
        }
        if (!required.SetEquals(included))
            throw new HubPlanValidationException("The export is missing an exact workout revision required by the plan.");
        return new(plan.Name, entry.ContentHash!, export.Plan.GetRawText(), workouts);
    }

    /// <summary>Validates one exact Hub workout entry (GET /workouts/{id}/versions/{version}) for the local library.</summary>
    public static ValidatedHubWorkout ReadWorkoutEntry(ReadOnlyMemory<byte> body, HubRevisionKey requested)
    {
        using var json = JsonDocument.Parse(body, new JsonDocumentOptions { MaxDepth = 32 });
        CheckJson(json.RootElement, allowNull: false);
        if (json.RootElement.ValueKind != JsonValueKind.Object)
            throw new HubPlanValidationException("Use a Hub catalog v1 workout entry.");
        var workout = ReadWorkout(json.RootElement);
        if (workout.Key != requested)
            throw new HubPlanValidationException("The workout entry does not match the requested revision.");
        return workout;
    }

    private static HashSet<HubRevisionKey> References(Block?[] blocks)
    {
        var weeks = 0;
        var sessions = new HashSet<Guid>();
        var keys = new HashSet<HubRevisionKey>();
        foreach (var block in blocks)
        {
            if (block is not { Phase: { } phase, Weeks.Length: >= 1 and <= 104 } || !Term().IsMatch(phase) ||
                !Text(block.Name, 160, nonempty: true) || !Extensions(block.Extensions))
                throw new HubPlanValidationException("A plan block is invalid.");
            weeks += block.Weeks.Length;
            if (weeks > 104) throw new HubPlanValidationException("A plan can contain at most 104 weeks.");
            foreach (var week in block.Weeks)
            {
                if (week is not { Sessions.Length: <= 21 } || !Text(week.Note, 2000) ||
                    (week.Focus is { } focus && !Term().IsMatch(focus)) || !Extensions(week.Extensions))
                    throw new HubPlanValidationException("A plan week is invalid.");
                foreach (var session in week.Sessions)
                {
                    if (session is not { DayOfWeek: >= 1 and <= 7, Workout: { Version: > 0 } reference } ||
                        !sessions.Add(session.SessionId) || reference.Id == Guid.Empty ||
                        !Text(session.Note, 2000) || !Extensions(session.Extensions))
                        throw new HubPlanValidationException("A plan session or its exact workout reference is invalid.");
                    keys.Add(new(reference.Id, reference.Version));
                }
            }
        }
        return keys;
    }

    private static ValidatedHubWorkout ReadWorkout(JsonElement json)
    {
        var entry = json.Deserialize<WorkoutEntry>(Options);
        if (entry is not { CatalogSchemaVersion: 1, Type: "workout", Version: > 0, Status: "current" or "superseded",
            Classification: { Difficulty: "easy" or "moderate" or "hard" } classification, Metrics: { } metrics } ||
            entry.Id == Guid.Empty || !HasAttribution(entry.Attribution) || !Focus(classification.TrainingFocus) ||
            !Metric(metrics.DurationSeconds) || !Metric(metrics.IntensityFactor) || !Metric(metrics.EstimatedTss) ||
            entry.Definition.ValueKind != JsonValueKind.Object)
            throw new HubPlanValidationException("A workout entry does not match Hub catalog v1.");
        var raw = entry.Definition.GetRawText();
        if (Encoding.UTF8.GetByteCount(raw) > WorkoutJson.MaximumBytes)
            throw new HubPlanValidationException("A workout definition exceeds the native size limit.");
        var workout = WorkoutJson.Read(raw);
        if (workout is not { DocumentType: "workout" } ||
            WorkoutRules.Validate(workout).FirstOrDefault(issue => issue.Severity == "error") is not null)
            throw new HubPlanValidationException("A required workout revision is invalid or requires an unsupported capability.");

        var canonical = $"{{\"classification\":{{\"trainingFocus\":\"{classification.TrainingFocus}\",\"difficulty\":\"{classification.Difficulty}\"}},\"definition\":{WorkoutJson.Write(workout)}}}";
        if (entry.ContentHash != Hash(Encoding.UTF8.GetBytes(canonical)))
            throw new HubPlanValidationException("A required workout revision has an invalid content hash.");
        return new(new(entry.Id, entry.Version), entry.ContentHash!, json.GetRawText());
    }

    private static bool Metric(double? value) => value is null || double.IsFinite(value.Value) && value >= 0;
    private static bool Focus(string? value) => value is "endurance" or "tempo" or "sweetSpot" or "threshold" or
        "vo2max" or "anaerobic" or "sprint" or "mixed" or "recovery" or "assessment";
    private static bool HasAttribution(Attribution? value) => value is { License: "CC-BY-SA-4.0" } &&
        Text(value.Author, 160, required: true);
    private static bool Text(string? value, int max, bool required = false, bool nonempty = false) => value is null
        ? !required
        : value.Length <= max && !value.Contains('\0') && (!(required || nonempty) || WorkoutRules.TrimText(value).Length > 0);
    private static bool Extensions(Dictionary<string, JsonElement>? value) => value is null ||
        value.Count <= WorkoutRules.MaximumExtensions && value.All(pair =>
            WorkoutRules.IsExtensionName(pair.Key) && pair.Value.ValueKind == JsonValueKind.Object);

    private static void CheckJson(JsonElement node, bool allowNull)
    {
        switch (node.ValueKind)
        {
            case JsonValueKind.Object:
                var names = new HashSet<string>(StringComparer.Ordinal);
                foreach (var property in node.EnumerateObject())
                {
                    if (!names.Add(property.Name)) throw new HubPlanValidationException("The export has duplicate object keys.");
                    // Catalog estimates are explicitly nullable and optional extension objects are inert JSON.
                    var allowsNull = allowNull || property.Name is "intensityFactor" or "estimatedTss" ||
                        property.Name == "extensions" && property.Value.ValueKind == JsonValueKind.Object;
                    CheckJson(property.Value, allowsNull);
                }
                break;
            case JsonValueKind.Array:
                foreach (var item in node.EnumerateArray()) CheckJson(item, allowNull);
                break;
            case JsonValueKind.Null when !allowNull:
                throw new HubPlanValidationException("The export has an unexpected null.");
        }
    }

    private static string PlanHash(JsonElement plan)
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer, new JsonWriterOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping }))
            WriteNormalized(plan, writer);
        return Hash(buffer.GetBuffer().AsSpan(0, (int)buffer.Length));
    }

    private static string Hash(ReadOnlySpan<byte> content) =>
        "sha256:" + Convert.ToHexStringLower(SHA256.HashData(content));

    private static void WriteNormalized(JsonElement node, Utf8JsonWriter writer)
    {
        switch (node.ValueKind)
        {
            case JsonValueKind.Object:
                writer.WriteStartObject();
                foreach (var property in node.EnumerateObject().OrderBy(property => property.Name, CodePointOrder))
                {
                    writer.WritePropertyName(property.Name);
                    WriteNormalized(property.Value, writer);
                }
                writer.WriteEndObject();
                break;
            case JsonValueKind.Array:
                writer.WriteStartArray();
                foreach (var item in node.EnumerateArray()) WriteNormalized(item, writer);
                writer.WriteEndArray();
                break;
            default:
                node.WriteTo(writer);
                break;
        }
    }

    // Hub sorts keys by Unicode code point, including inside retained extension objects.
    private static readonly IComparer<string> CodePointOrder = Comparer<string>.Create((left, right) =>
    {
        var a = left!.EnumerateRunes();
        var b = right!.EnumerateRunes();
        while (a.MoveNext())
        {
            if (!b.MoveNext()) return 1;
            var comparison = a.Current.Value.CompareTo(b.Current.Value);
            if (comparison != 0) return comparison;
        }
        return b.MoveNext() ? -1 : 0;
    });
}
