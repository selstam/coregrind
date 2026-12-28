namespace CoreGrind.Core.Workouts;

public static class WorkoutCatalogMetrics
{
    // Hub catalog intensity is independent of rider FTP. It uses full 30-second
    // windows over the workout's relative one-second power targets.
    public static double? IntensityFactor(CompiledWorkout workout)
    {
        const int windowSeconds = 30;
        if (workout.DurationSeconds < windowSeconds || workout.Occurrences.Any(occurrence =>
                occurrence.Interval.Power?.Unit != "ftp"))
            return null;

        var buffer = new double[windowSeconds];
        var samples = 0;
        double sum = 0, fourth = 0;
        foreach (var occurrence in workout.Occurrences)
        {
            var duration = occurrence.Interval.DurationSeconds!.Value;
            var power = occurrence.Interval.Power!;
            for (var second = 0; second < duration; second++)
            {
                var target = power.Target ?? (power.Minimum is double minimum
                    ? (minimum + power.Maximum!.Value) / 2
                    : power.Start!.Value + (power.End!.Value - power.Start.Value) * ((second + 0.5) / duration));
                var slot = samples % windowSeconds;
                sum += target - buffer[slot];
                buffer[slot] = target;
                if (++samples >= windowSeconds) fourth += Math.Pow(sum / windowSeconds, 4);
            }
        }
        return Math.Pow(fourth / (samples - windowSeconds + 1), 0.25);
    }

    public static double? EstimatedTss(double durationSeconds, double? intensityFactor) =>
        intensityFactor is double factor ? durationSeconds / 3600 * Math.Pow(factor, 2) * 100 : null;
}
