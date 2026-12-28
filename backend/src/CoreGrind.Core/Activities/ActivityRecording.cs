using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using CoreGrind.Core.Profiles;
using CoreGrind.Core.Workouts;

namespace CoreGrind.Core.Activities;

public sealed record ActivityRecording
{
    public required string OwnerId { get; init; }
    public required Guid Id { get; init; }
    public required ActivitySnapshot Snapshot { get; init; }
    public required string Name { get; init; }
    public required string Notes { get; init; }
    public required int? Rpe { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Visibility { get; init; }
    public required JsonElement Preferences { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Mode { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public VirtualDistance? VirtualDistance { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? CheerCount { get; init; }
    public ActivityTelemetry? Telemetry { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ActivityImport? Import { get; init; }
}
/// <summary>Provenance of a ride imported from a file instead of recorded by CoreGrind.</summary>
public sealed record ActivityImport(string Format, string FileSha256, string? DeviceName);
public sealed record VirtualDistance
{
    public required int CalculationVersion { get; init; }
    public required double DistanceMeters { get; init; }
    public required double CoveredSeconds { get; init; }
}
public sealed record RampEnd(double ActiveSeconds, string Reason);
public sealed record ActivitySnapshot
{
    public required int SchemaVersion { get; init; }
    public required Guid Id { get; init; }
    public required string OwnerId { get; init; }
    public required Guid? WorkoutId { get; init; }
    public required long? WorkoutRevision { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public Guid? HubWorkoutId { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public Guid? CalendarEntryId { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? TimeZone { get; init; }
    public required WorkoutDocument? Workout { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public RampEnd? RampEnd { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? FtpControlFailed { get; init; }
    public required double? FtpWatts { get; init; }
    public required double? WeightKg { get; init; }
    public required string Status { get; init; }
    public required string? PauseReason { get; init; }
    public required double ActiveSeconds { get; init; }
    public required int IntensityPercent { get; init; }
    public required int InitialIntensityPercent { get; init; }
    public required DateTimeOffset PreparedAtUtc { get; init; }
    public required DateTimeOffset? StartedAtUtc { get; init; }
    public required DateTimeOffset? EndedAtUtc { get; init; }
    public required DateTimeOffset UpdatedAtUtc { get; init; }
    public required ActivityEvent[] Events { get; init; }
    public required string[] DeliveredPromptKeys { get; init; }
    public required JsonElement[] TelemetrySamples { get; init; }
    public required string ControlMode { get; init; }
    public required string SyncState { get; init; }
}
public sealed record ActivityEvent(string Type, double ActiveSeconds, DateTimeOffset AtUtc,
    string? OccurrenceKey = null, string? PromptKey = null, int? IntensityPercent = null, string? PauseReason = null);
public sealed record ActivityTelemetry(int SchemaVersion, ActivitySource[] Sources, SensorEvent[] Events, ActivitySample[] Samples);
public sealed record ActivitySource(string Id, string Name, string Kind, string[] Metrics);
public sealed record SensorEvent(string SourceId, string Type, double ActiveSeconds, DateTimeOffset AtUtc);
public sealed record ActivitySample
{
    public required string SourceId { get; init; }
    public required DateTimeOffset ObservedAtUtc { get; init; }
    public required double ActiveSeconds { get; init; }
    public required string ContinuityId { get; init; }
    public required double? PowerWatts { get; init; }
    public required double? HeartRateBpm { get; init; }
    public required double? CadenceRpm { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? SpeedMetersPerSecond { get; init; }
}

public static class ActivityRules
{
    public const int MaximumBytes = 64 * 1024 * 1024;
    private const double MaximumFitTimerSeconds = 4_294_967; // FIT stores timer milliseconds in a uint32.
    public static readonly string[] Metrics = ["powerWatts", "heartRateBpm", "cadenceRpm", "speedMetersPerSecond"];
    public static void Validate(ActivityRecording r, string ownerId, Guid id)
    {
        static void Require(bool valid, string message) { if (!valid) throw new ArgumentException(message); }
        static bool Text(string? text, int max, bool required = false) => text is not null && text.Length <= max &&
            !text.Contains('\0') && (!required || !string.IsNullOrWhiteSpace(text));
        static bool Value(double? value, double min, double max) => value is null || double.IsFinite(value.Value) && value >= min && value <= max;
        static bool Intensity(int value) => value is >= 50 and <= 150;
        static bool Utc(DateTimeOffset value) => value.Offset == TimeSpan.Zero && value.Year is >= 1990 and <= 2100;
        Require(r.Snapshot is not null && r.Id != Guid.Empty && r.Id == id && r.OwnerId == ownerId &&
            r.Snapshot.Id == id && r.Snapshot.OwnerId == ownerId, "Activity ownership or identity does not match the signed-in account.");
        var s = r.Snapshot!;
        Require(Text(r.Name, 160, true) && Text(r.Notes, 8000) && r.Rpe is null or >= 1 and <= 10, "Activity name, notes or effort is invalid.");
        Require(r.Visibility is null || ProfileRules.IsSupportedVisibility(r.Visibility), "Activity visibility is invalid.");
        Require(s.SchemaVersion == 1 && s.ControlMode == "manual" && s.SyncState == "pending" &&
            s.Status is "completed" or "endedEarly" && s.PauseReason is null, "Only finalized manual activity recordings are supported.");
        Require(Value(s.ActiveSeconds, 0, MaximumFitTimerSeconds) &&
            Intensity(s.IntensityPercent) && Intensity(s.InitialIntensityPercent) && Value(s.FtpWatts, 0.001, 1000000) && Value(s.WeightKg, 0.001, 10000), "Activity duration, intensity or profile snapshot is invalid.");
        if (s.Workout is { } workout)
        {
            Require(workout.DocumentType == "workout" && !WorkoutRules.Validate(workout).Any(i => i.Severity == "error"), "The workout snapshot is invalid.");
            var plan = WorkoutCompiler.Compile(workout);
            var duration = plan.DurationSeconds;
            Require(Encoding.UTF8.GetByteCount(WorkoutJson.Write(workout)) <= WorkoutJson.MaximumBytes, "The workout snapshot exceeds the native document size limit.");
            // The Ramp FTP test ends in free spin after its ramp; the Baseline Test continues with the rest of the workout.
            var continues = WorkoutCompiler.ContinuesAfterRamp(workout.CoreGrindFtpTest);
            if (s.RampEnd is { } ramp)
            {
                Require(workout.CoreGrindFtpTest is { ProtocolId: "ftp-ramp" or "baseline", EndRampOnPedalStop: true } &&
                    ramp.Reason is "manual" or "pedalStop" or "lastStep" && double.IsFinite(ramp.ActiveSeconds) &&
                    ramp.ActiveSeconds >= 0 && ramp.ActiveSeconds <= Math.Min(duration, s.ActiveSeconds) &&
                    (continues || s.Status == "endedEarly"),
                    "The ramp finish is invalid.");
                if (continues) duration = WorkoutCompiler.Performed(plan, workout.CoreGrindFtpTest, ramp.ActiveSeconds).DurationSeconds;
            }
            Require((s.RampEnd is not null && !continues || s.ActiveSeconds <= duration + 0.001) &&
                (s.Status != "completed" || Math.Abs(s.ActiveSeconds - duration) < 0.001), "Activity duration does not match the workout snapshot.");
        }
        else
        {
            Require(s.WorkoutId is null && s.WorkoutRevision is null && s.RampEnd is null && s.FtpControlFailed is null && s.Status == "completed" &&
                s.IntensityPercent == 100 && s.InitialIntensityPercent == 100 && s.DeliveredPromptKeys is { Length: 0 },
                "A free ride cannot contain a workout reference, intensity adjustments or delivered prompts.");
        }
        Require(Utc(s.PreparedAtUtc) && s.StartedAtUtc is { } start && Utc(start) && s.EndedAtUtc is { } end && Utc(end) &&
            s.PreparedAtUtc <= start && start <= end && Utc(s.UpdatedAtUtc), "Activity timestamps must be valid UTC instants in chronological order.");
        Require(s.WorkoutRevision is null or > 0 && (s.WorkoutId is null) == (s.WorkoutRevision is null), "The source workout reference is invalid.");
        Require((s.HubWorkoutId is null || (s.HubWorkoutId != Guid.Empty && s.WorkoutId is not null)) &&
            (s.CalendarEntryId is null || (s.CalendarEntryId != Guid.Empty && s.Workout is not null)),
            "The calendar or Hub workout reference is invalid.");
        Require(s.TimeZone is null || (s.TimeZone.Length is > 0 and <= 100 &&
            TimeZoneInfo.TryFindSystemTimeZoneById(s.TimeZone, out _)), "The activity time zone is invalid.");
        Require(s.Events is { Length: > 0 and <= 100000 } && s.DeliveredPromptKeys is { Length: <= 50000 } && s.TelemetrySamples is { Length: 0 }, "Activity journals exceed their supported bounds.");
        foreach (var e in s.Events!)
            Require(e is not null && e.Type is "start" or "pause" or "resume" or "intensity" or "interval" or "prompt" or "complete" or "endEarly" or "recover" or "ergOn" or "ergOff" &&
                Value(e.ActiveSeconds, 0, s.ActiveSeconds) && Utc(e.AtUtc) &&
                (e.OccurrenceKey is null || Text(e.OccurrenceKey, 200)) && (e.PromptKey is null || Text(e.PromptKey, 300)) &&
                (e.IntensityPercent is null || Intensity(e.IntensityPercent.Value)) &&
                e.PauseReason is null or "manual" or "settings" or "recovered" or "storage" or "account" or "autoPause" or "ftpFreeSpin", "An activity event is invalid.");
        if (s.Workout is null)
            Require(s.Events!.All(e => e.Type is not ("intensity" or "interval" or "prompt" or "endEarly") &&
                e.OccurrenceKey is null && e.PromptKey is null && e.IntensityPercent is null),
                "A free ride cannot contain workout-specific events.");
        Require(s.Events!.Any(e => e.Type == "start") && s.Events.Last().Type == (s.Status == "completed" ? "complete" : "endEarly"), "Activity start/finish events are missing.");
        Require(s.DeliveredPromptKeys!.All(key => Text(key, 300, true)), "A delivered message key is invalid.");
        Require(r.Preferences.ValueKind == JsonValueKind.Object, "Activity presentation preferences are required.");
        Require(r.Mode is null or "manual" or "sensors", "Activity workout mode is invalid.");
        if (r.VirtualDistance is { } distance)
            Require(r.Mode != "manual" && distance.CalculationVersion == 1 && distance.CoveredSeconds > 0 &&
                Value(distance.CoveredSeconds, 0, s.ActiveSeconds + 1e-6) &&
                Value(distance.DistanceMeters, 0, 30 * distance.CoveredSeconds + 1e-6),
                "Activity virtual distance is invalid.");
        if (r.Import is { } import)
            Require(import.Format == "fit" && import.FileSha256 is { Length: 64 } && import.FileSha256.All(Uri.IsHexDigit) &&
                (import.DeviceName is null || Text(import.DeviceName, 160)) && s.Workout is null,
                "The activity import details are invalid.");
        if (r.Telemetry is not { } t) return;
        Require(t.SchemaVersion == 1 && t.Sources is { Length: <= 128 } && t.Events is { Length: <= 100000 } &&
            t.Samples is { Length: <= 1000000 }, "Sensor recording exceeds supported bounds.");
        Require(r.Mode != "manual" || (t.Sources!.Length == 0 && t.Events!.Length == 0 && t.Samples!.Length == 0),
            "A Manual workout cannot contain sensor data.");
        var sources = new Dictionary<string, ActivitySource>(StringComparer.Ordinal);
        foreach (var source in t.Sources!)
        {
            Require(source is not null && Text(source.Id, 128, true) && Text(source.Name, 160) && source.Kind is "virtual" or "physical" &&
                source.Metrics is { Length: > 0 and <= 4 } && source.Metrics.Distinct().Count() == source.Metrics.Length &&
                source.Metrics.All(Metrics.Contains) && sources.TryAdd(source.Id, source), "A sensor source is invalid or duplicated.");
        }
        double previous = 0;
        foreach (var sample in t.Samples!)
        {
            Require(sample is not null && sources.ContainsKey(sample.SourceId) && Value(sample.ActiveSeconds, previous, s.ActiveSeconds) &&
                Utc(sample.ObservedAtUtc) && sample.ObservedAtUtc >= s.StartedAtUtc && sample.ObservedAtUtc <= s.EndedAtUtc && Text(sample.ContinuityId, 64, true) && Value(sample.PowerWatts, 0, 5000) &&
                Value(sample.HeartRateBpm, 1, 255) && Value(sample.CadenceRpm, 0, 300) &&
                Value(sample.SpeedMetersPerSecond, 0, 30), "A sensor sample is invalid.");
            var source = sources[sample!.SourceId];
            Require((sample.PowerWatts is null || source.Metrics.Contains("powerWatts")) &&
                (sample.HeartRateBpm is null || source.Metrics.Contains("heartRateBpm")) &&
                (sample.CadenceRpm is null || source.Metrics.Contains("cadenceRpm")) &&
                (sample.SpeedMetersPerSecond is null || source.Metrics.Contains("speedMetersPerSecond")),
                "A sample contains an unadvertised measurement.");
            previous = sample.ActiveSeconds;
        }
        foreach (var e in t.Events!)
            Require(e is not null && sources.ContainsKey(e.SourceId) && e.Type is "connected" or "disconnected" &&
                Value(e.ActiveSeconds, 0, s.ActiveSeconds) && Utc(e.AtUtc), "A sensor connection event is invalid.");
    }

    private static readonly JsonSerializerOptions Options = CreateOptions();
    private static JsonSerializerOptions CreateOptions()
    {
        var options = new JsonSerializerOptions(WorkoutJson.Options) { DefaultIgnoreCondition = JsonIgnoreCondition.Never };
        options.Converters.Add(new UtcConverter()); options.Converters.Add(new WorkoutConverter());
        return options;
    }
    private sealed class UtcConverter : JsonConverter<DateTimeOffset>
    {
        public override DateTimeOffset Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options)
        {
            var value = reader.GetDateTimeOffset();
            if (value.Offset != TimeSpan.Zero) throw new JsonException("Use UTC timestamps.");
            return value;
        }
        public override void Write(Utf8JsonWriter writer, DateTimeOffset value, JsonSerializerOptions options) => writer.WriteStringValue(value.UtcDateTime);
    }
    private sealed class WorkoutConverter : JsonConverter<WorkoutDocument>
    {
        public override WorkoutDocument? Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options) => JsonSerializer.Deserialize<WorkoutDocument>(ref reader, WorkoutJson.Options);
        public override void Write(Utf8JsonWriter writer, WorkoutDocument value, JsonSerializerOptions options) => JsonSerializer.Serialize(writer, value, WorkoutJson.Options);
    }
    public static string Write(ActivityRecording record) => JsonSerializer.Serialize(record, Options);
    public static ActivityRecording Read(string json)
    {
        using var document = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 16 });
        static void Check(JsonElement element)
        {
            if (element.ValueKind == JsonValueKind.Object)
            {
                var names = new HashSet<string>(StringComparer.Ordinal);
                foreach (var property in element.EnumerateObject())
                {
                    if (property.Name.Contains('\0') || !names.Add(property.Name)) throw new JsonException("Invalid or duplicated property.");
                    Check(property.Value);
                }
            }
            else if (element.ValueKind == JsonValueKind.Array) foreach (var value in element.EnumerateArray()) Check(value);
            else if (element.ValueKind == JsonValueKind.String && element.GetString()!.Contains('\0')) throw new JsonException("Null characters are not supported.");
        }
        Check(document.RootElement);
        return JsonSerializer.Deserialize<ActivityRecording>(json, Options) ?? throw new JsonException("Missing activity.");
    }

    // Object member order does not affect idempotency; journal/sample array order does.
    public static string UploadHash(ActivityRecording record)
    {
        var node = JsonNode.Parse(Write(record))!;
        node["snapshot"]!.AsObject().Remove("updatedAtUtc");
        node.AsObject().Remove("preferences");
        node.AsObject().Remove("cheerCount");
        if (record.Visibility == ProfileRules.PrivateVisibility) node.AsObject().Remove("visibility");
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer)) Canonical(writer, node);
        return Convert.ToHexString(SHA256.HashData(buffer.ToArray()));
    }
    private static void Canonical(Utf8JsonWriter writer, JsonNode? node)
    {
        if (node is JsonObject obj)
        {
            writer.WriteStartObject();
            foreach (var (key, value) in obj.OrderBy(p => p.Key, StringComparer.Ordinal)) { writer.WritePropertyName(key); Canonical(writer, value); }
            writer.WriteEndObject();
        }
        else if (node is JsonArray array) { writer.WriteStartArray(); foreach (var value in array) Canonical(writer, value); writer.WriteEndArray(); }
        else if (node is null) writer.WriteNullValue();
        else node.WriteTo(writer);
    }
    public static string SensorData(ActivityRecording r) => r.Telemetry?.Sources.Select(s => s.Kind).Distinct().ToArray() switch
    {
        { Length: > 1 } => "Mixed sensor data", ["virtual"] => "Virtual sensor data", ["physical"] => "Sensor data", _ => "No sensor data"
    };
}
