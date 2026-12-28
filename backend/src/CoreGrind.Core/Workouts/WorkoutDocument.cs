using System.Text.Json;
using System.Text.Json.Serialization;

namespace CoreGrind.Core.Workouts;

public sealed record WorkoutDocument
{
    public int SchemaVersion { get; init; }
    public string? DocumentType { get; init; }
    public string? Name { get; init; }
    public string? Description { get; init; }
    public string?[]? Tags { get; init; }
    public string? Sport { get; init; }
    public BlockDefinition[]? BlockDefinitions { get; init; }
    public WorkoutStep[]? Sequence { get; init; }
    public TargetTolerance? Tolerance { get; init; }
    public FtpTestProtocol? CoreGrindFtpTest { get; init; }
    public bool? DisableIntensityChange { get; init; }
    public string? SimulationMode { get; init; }
    public string?[]? Requires { get; init; }
    public Dictionary<string, JsonElement>? Extensions { get; init; }
}

public sealed record FtpTestProtocol(string ProtocolId, int ProtocolVersion, string[] ScoredIntervalIds, bool? EndRampOnPedalStop = null,
    string? HeartRateIntervalId = null);

public sealed record BlockDefinition(string? Id, string? Name, WorkoutStep[]? Intervals);

// One wire shape; semantic validation enforces the interval/block union strictly.
public sealed record WorkoutStep
{
    public string? Id { get; init; }
    public string? Type { get; init; }
    public string? Name { get; init; }
    public string? NameMode { get; init; }
    public string? Description { get; init; }
    public double? DurationSeconds { get; init; }
    public TargetShape? Power { get; init; }
    public string? ErgMode { get; init; }
    public HeartRateLimit? HeartRateLimit { get; init; }
    public GradeProfile? GradeProfile { get; init; }
    public Dictionary<string, JsonElement>? Extensions { get; init; }
    public TargetShape? CadenceRpm { get; init; }
    public CoachingPrompt[]? Prompts { get; init; }
    public TargetTolerance? Tolerance { get; init; }
    public string? BlockRef { get; init; }
    public double? RepeatCount { get; init; }
    public WorkoutStep? RecoveryBetweenRepetitions { get; init; }
}

public sealed record TargetShape(string? Unit = null, double? Target = null,
    double? Minimum = null, double? Maximum = null, double? Start = null, double? End = null);
/// <summary>Keeps heart rate at or below <see cref="Maximum"/> by adjusting a steady ERG interval's target.
/// <c>sessionMaximum</c> is a ratio of the session's highest heart rate so far; <c>bpm</c> is absolute.</summary>
public sealed record HeartRateLimit(string? Unit, double? Maximum);
public sealed record TargetTolerance(double? PowerWatts = null, double? PowerRatio = null, double? CadenceRpm = null);
public sealed record CoachingPrompt(string? Id, string? Anchor, double? OffsetSeconds, string? Text,
    double? DisplayDurationSeconds = null, double? CountdownDurationSeconds = null, bool? Speak = null);
public sealed record GradeProfile(string? Interpolation, GradePoint?[]? Points);
public sealed record GradePoint(double? OffsetSeconds, double? Percent);
public sealed record WorkoutIssue(string Path, string Message, string Severity = "error");

public static class WorkoutJson
{
    public const int MaximumBytes = 262144;
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
        NumberHandling = JsonNumberHandling.Strict,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        MaxDepth = 16,
    };

    public static string Write(WorkoutDocument document) => JsonSerializer.Serialize(document, Options);
    public static WorkoutDocument? Read(string json)
    {
        using var parsed = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 16 });
        void Check(JsonElement value)
        {
            if (value.ValueKind == JsonValueKind.Object)
            {
                var names = new HashSet<string>(StringComparer.Ordinal);
                foreach (var property in value.EnumerateObject())
                {
                    if (!names.Add(property.Name)) throw new JsonException("Duplicate JSON property.");
                    Check(property.Value);
                }
            }
            else if (value.ValueKind == JsonValueKind.Array) foreach (var element in value.EnumerateArray()) Check(element);
        }
        Check(parsed.RootElement);
        return JsonSerializer.Deserialize<WorkoutDocument>(json, Options);
    }
}

public sealed class LibraryEntry
{
    public Guid Id { get; set; } = Guid.CreateVersion7();
    public string? TrainingFocus { get; set; }
    public double? IntensityFactor { get; set; }
    public string UserId { get; set; } = "";
    public string Kind { get; set; } = "workout";
    public string Name { get; set; } = "";
    public string NormalizedName { get; set; } = "";
    public string DefinitionJson { get; set; } = "";
    public string? ImportFileHash { get; set; }
    public Guid? CommunityRevisionId { get; set; }
    public long Revision { get; set; } = 1;
    public double DurationSeconds { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }
    public DateTimeOffset UpdatedAtUtc { get; set; }
    public DateTimeOffset? DeletedAtUtc { get; set; }
}
