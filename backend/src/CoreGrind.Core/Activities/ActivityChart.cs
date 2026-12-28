using CoreGrind.Core.Workouts;

namespace CoreGrind.Core.Activities;

public sealed record ActivityChartPoint(double Seconds, double Value);
public sealed record ActivityChartTrace(ActivityChartPoint[] Points, double Minimum, double Maximum, bool ShowLatest);
public sealed record ActivityChartSegment(string Key, double Start, double End, double? A, double? B, double? Minimum, int? Zone);
public sealed record ActivityChartProfile(double DurationSeconds, string Unit, ActivityChartSegment[] Segments, double Maximum, bool TooLarge);
public sealed record ActivityChart(ActivityChartProfile? Profile, ActivityChartTrace Power, ActivityChartTrace HeartRate, ActivityChartTrace Cadence)
{
    private const int MaximumPoints = 600;
    private const int MaximumSegments = 2000;
    private static readonly double[] ZoneCeilings = [0.55, 0.75, 0.9, 1.05, 1.2, 1.5];

    public static ActivityChart FromRecording(ActivityRecording record)
    {
        var samples = record.Telemetry?.Samples ?? [];
        return new(ProjectProfile(record.Snapshot),
            Trace(samples, sample => sample.PowerWatts),
            Trace(samples, sample => sample.HeartRateBpm),
            Trace(samples, sample => sample.CadenceRpm));
    }

    private static ActivityChartTrace Trace(ActivitySample[] samples, Func<ActivitySample, double?> select)
    {
        var count = samples.Count(sample => select(sample).HasValue);
        var stride = Math.Max(1, (int)Math.Ceiling((count - 1) / (double)(MaximumPoints - 1)));
        var points = new List<ActivityChartPoint>(Math.Min(count, MaximumPoints));
        string? source = null;
        var showLatest = false;
        var index = 0;
        double maximum = 0;
        var minimum = double.PositiveInfinity;
        foreach (var sample in samples)
        {
            if (select(sample) is not double value)
            {
                if (sample.SourceId == source) showLatest = false;
                continue;
            }
            source = sample.SourceId;
            showLatest = true;
            maximum = Math.Max(maximum, value);
            minimum = Math.Min(minimum, value);
            if (index % stride == 0 || index == count - 1) points.Add(new(sample.ActiveSeconds, value));
            index++;
        }
        // Same as the browser's recordedChartTrace: 0 when the trace has no readings.
        return new(points.ToArray(), count == 0 ? 0 : minimum, maximum, showLatest);
    }

    private static ActivityChartProfile? ProjectProfile(ActivitySnapshot snapshot)
    {
        if (snapshot.Workout is not { } workout) return null;
        var plan = WorkoutCompiler.Performed(WorkoutCompiler.Compile(workout), workout.CoreGrindFtpTest,
            snapshot.RampEnd?.ActiveSeconds);
        var unit = snapshot.FtpWatts.HasValue || plan.Occurrences.Any(o => o.Interval.Power?.Unit == "watts") ? "watts" : "ftp";
        var changes = snapshot.Events.Where(e => e.Type == "intensity" && e.IntensityPercent.HasValue)
            .Take(MaximumSegments + 1).OrderBy(e => e.ActiveSeconds).ToArray();
        if (plan.Occurrences.Count + changes.Length > MaximumSegments)
            return new(plan.DurationSeconds, unit, [], 1, true);

        var segments = new List<ActivityChartSegment>();
        var changeIndex = 0;
        var intensity = snapshot.InitialIntensityPercent;
        var maximum = unit == "ftp" ? 1d : 100d;
        foreach (var occurrence in plan.Occurrences)
        {
            var duration = occurrence.Interval.DurationSeconds!.Value;
            var offset = occurrence.OffsetSeconds;
            var end = offset + duration;
            var cuts = changes.Where(change => change.ActiveSeconds > offset && change.ActiveSeconds < end)
                .Select(change => change.ActiveSeconds).Append(offset).Append(end);
            if (snapshot.ActiveSeconds > offset && snapshot.ActiveSeconds < end) cuts = cuts.Append(snapshot.ActiveSeconds);
            var times = cuts.Distinct().Order().ToArray();
            for (var index = 0; index < times.Length - 1; index++)
            {
                var start = times[index];
                var finish = times[index + 1];
                while (changeIndex < changes.Length && changes[changeIndex].ActiveSeconds <= start)
                    intensity = changes[changeIndex++].IntensityPercent!.Value;
                var target = occurrence.Interval.Power;
                var scale = (start >= snapshot.ActiveSeconds ? snapshot.IntensityPercent : intensity) / 100d;
                if (target?.Unit == "ftp" && snapshot.FtpWatts is double ftp) scale *= ftp;
                var targetUnit = target?.Unit == "ftp" && snapshot.FtpWatts.HasValue ? "watts" : target?.Unit;
                var a = targetUnit == unit ? Upper(target!, (start - offset) / duration) * scale : null;
                var b = targetUnit == unit ? Upper(target!, (finish - offset) / duration) * scale : null;
                var minimum = targetUnit == unit ? target!.Minimum * scale : null;
                int? zone = a.HasValue && snapshot.FtpWatts is double watts ? Zone(a.Value / watts) : null;
                maximum = Math.Max(maximum, Math.Max(a ?? 0, b ?? 0));
                segments.Add(new($"{segments.Count}", start, finish, a, b, minimum, zone));
            }
        }
        return new(plan.DurationSeconds, unit, segments.ToArray(), maximum * 1.1, false);
    }

    private static double? Upper(TargetShape target, double fraction) =>
        target.Target ?? target.Maximum ?? (target.Start is double a && target.End is double b
            ? a + (b - a) * Math.Clamp(fraction, 0, 1) : null);

    private static int Zone(double ratio)
    {
        var index = Array.FindIndex(ZoneCeilings, ceiling => ratio <= ceiling);
        return index < 0 ? 7 : index + 1;
    }
}
