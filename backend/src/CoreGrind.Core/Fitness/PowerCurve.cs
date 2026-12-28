using CoreGrind.Core.Activities;

namespace CoreGrind.Core.Fitness;

/// <summary>The best average power for a duration within one ride, starting at <see cref="StartSeconds"/> of active time.</summary>
public sealed record PowerCurvePoint(int DurationSeconds, double AverageWatts, double StartSeconds);

/// <summary>
/// Best rolling averages of measured power (ADR 0042). A window counts when it lies in continuous physical
/// power without a pause. ERG and manual riding count alike: the rider produced the power either way.
/// Virtual (simulated) power never counts.
/// </summary>
public static class PowerCurve
{
    public static IReadOnlyList<int> StandardDurations => FitnessParameters.PowerCurveDurations;

    public static PowerCurvePoint[] Calculate(ActivityRecording recording) => Calculate(recording, StandardDurations);

    public static PowerCurvePoint[] Calculate(ActivityRecording recording, IReadOnlyList<int> durations)
    {
        var spans = FtpAssessmentRules.ContinuousPower(recording).Where(span => span.Kind == "physical").ToArray();
        if (spans.Length == 0) return [];
        var points = new List<PowerCurvePoint>();
        foreach (var duration in durations.Where(duration => duration > 0).Distinct().Order())
            if (FtpAssessmentRules.Best(spans, duration, 0, recording.Snapshot.ActiveSeconds) is { } best)
                points.Add(new(duration, best.AverageWatts, best.StartSeconds));
        return points.ToArray();
    }

}
