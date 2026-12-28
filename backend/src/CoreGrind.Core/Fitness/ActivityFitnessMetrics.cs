using System.Text.Json;
using CoreGrind.Core.Activities;

namespace CoreGrind.Core.Fitness;

/// <summary>Per-activity values stored with each ride so fitness views do not re-read every recording.</summary>
public static class ActivityFitnessMetrics
{
    /// <summary>Older rides are recalculated after startup; see <see cref="FitnessParameters.MetricsVersion"/>.</summary>
    public const int CurrentVersion = FitnessParameters.MetricsVersion;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static (double? TrainingStressScore, string PowerCurveJson) Calculate(ActivityRecording recording)
    {
        var tss = ActivityTrainingLoad.TrainingStressScore(recording);
        return (tss is double value && double.IsFinite(value) ? value : null, WriteCurve(PowerCurve.Calculate(recording)));
    }

    public static void Apply(ActivityEntry entry, ActivityRecording recording)
    {
        var (tss, curve) = Calculate(recording);
        entry.TrainingStressScore = tss;
        entry.PowerCurveJson = curve;
        entry.MetricsVersion = CurrentVersion;
    }

    public static string WriteCurve(PowerCurvePoint[] points) => JsonSerializer.Serialize(points, Json);

    public static PowerCurvePoint[] ReadCurve(string? json) =>
        string.IsNullOrEmpty(json) ? [] : JsonSerializer.Deserialize<PowerCurvePoint[]>(json, Json) ?? [];
}
