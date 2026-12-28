namespace CoreGrind.Core.Activities;

public static class ActivityMetrics
{
    public static double CoveredSeconds(ActivitySample a, ActivitySample b)
    {
        var seconds = b.ActiveSeconds - a.ActiveSeconds;
        return a.SourceId == b.SourceId && a.ContinuityId == b.ContinuityId && seconds is > 0 and <= 2.5
            ? seconds
            : 0;
    }
    public static (double? Average, double? Maximum, double? Integral, double Covered) Statistics(
        ActivitySample[] samples, Func<ActivitySample, double?> value)
    {
        double integral = 0, covered = 0; double? maximum = null;
        ActivitySample? previous = null;
        for (var i = 0; i < samples.Length; i++)
        {
            var b = samples[i]; var y = value(b);
            if (y is null && previous?.SourceId != b.SourceId) continue;
            if (y is not null) maximum = maximum is null ? y : Math.Max(maximum.Value, y.Value);
            var a = previous; previous = b;
            if (a is null) continue;
            var x = value(a); var seconds = CoveredSeconds(a, b);
            if (x is null || y is null || seconds <= 0) continue;
            covered += seconds; integral += (x.Value + y.Value) / 2 * seconds;
        }
        return (covered > 0 ? integral / covered : null, maximum, covered > 0 ? integral : null, covered);
    }
}
