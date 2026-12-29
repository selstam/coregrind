namespace CoreGrind.Core.Workouts;

public static class WorkoutCatalogMetrics
{
    public static (double? TrainingStressScore, double? IntensityFactor) Estimate(CompiledWorkout workout, double? ftpWatts)
    {
        if (!(ftpWatts > 0) || workout.Occurrences.Any(row => row.Interval.Type == "freeRide" ||
            row.Interval.Power is null || row.Interval.Power.Unit == "ftp" && !(ftpWatts > 0))) return (null, null);
        var samples = new List<double>();
        foreach (var row in workout.Occurrences)
        {
            var interval = row.Interval;
            var power = interval.Power!;
            var duration = (int)interval.DurationSeconds!.Value;
            for (var second = 0; second < duration; second++)
            {
                var target = power.Target ?? (power.Minimum is double minimum
                    ? (minimum + power.Maximum!.Value) / 2
                    : power.Start!.Value + (power.End!.Value - power.Start.Value) * ((second + 0.5) / duration));
                samples.Add(power.Unit == "ftp" ? target * ftpWatts!.Value : target);
            }
        }
        if (samples.Count < 30) return (null, null);
        double rolling = 0, fourth = 0;
        for (var i = 0; i < samples.Count; i++)
        {
            rolling += samples[i];
            if (i >= 30) rolling -= samples[i - 30];
            if (i >= 29) fourth += Math.Pow(rolling / 30, 4);
        }
        var factor = Math.Pow(fourth / (samples.Count - 29), 0.25) / ftpWatts!.Value;
        return (EstimatedTss(workout.DurationSeconds, factor), factor);
    }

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
