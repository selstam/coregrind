namespace CoreGrind.Core.Activities;

public sealed record ActivityTrainingLoadMetrics(double? NormalizedPower, double? IntensityFactor,
    double? TrainingStressScore);

/// <summary>Calculates power-derived training load from a saved activity recording.</summary>
public static class ActivityTrainingLoad
{
    public static double? TrainingStressScore(ActivityRecording recording) => Calculate(recording).TrainingStressScore;

    public static ActivityTrainingLoadMetrics Calculate(ActivityRecording recording)
    {
        var snapshot = recording.Snapshot;
        var samples = recording.Telemetry?.Samples ?? [];
        if (samples.Length < 2) return new(null, null, null);

        double fourthPowerSum = 0;
        var windows = 0;
        var covered = 0d;
        double? previousWatts = null;
        ActivitySample? previous = null;
        var startSeconds = 0d;
        var nextSecond = 1d;
        var energyJoules = 0d;
        var cumulativeEnergy = new double[30];

        foreach (var sample in samples)
        {
            if (sample.PowerWatts is not { } watts)
            {
                if (previous?.SourceId == sample.SourceId) { previous = null; previousWatts = null; }
                continue;
            }
            var before = previous;
            var beforeWatts = previousWatts;
            previous = sample;
            previousWatts = watts;
            if (before is not null)
            {
                var span = sample.ActiveSeconds - before.ActiveSeconds;
                var contiguous = before.SourceId == sample.SourceId && before.ContinuityId == sample.ContinuityId &&
                    span is > 0 and <= 2.5;
                if (contiguous) covered += span;
                if (!contiguous || beforeWatts is null)
                {
                    startSeconds = sample.ActiveSeconds;
                    nextSecond = 1;
                    energyJoules = 0;
                    Array.Clear(cumulativeEnergy);
                    continue;
                }

                var start = before.ActiveSeconds - startSeconds;
                var end = sample.ActiveSeconds - startSeconds;
                var duration = end - start;
                for (; nextSecond <= end; nextSecond++)
                {
                    var offset = nextSecond - start;
                    var wattsAtSecond = beforeWatts.Value + (watts - beforeWatts.Value) * (offset / duration);
                    var energyAtSecond = energyJoules + ((beforeWatts.Value + wattsAtSecond) / 2) * offset;
                    var slot = (int)nextSecond % 30;
                    if (nextSecond >= 30)
                    {
                        var meanWatts = (energyAtSecond - cumulativeEnergy[slot]) / 30;
                        fourthPowerSum += Math.Pow(meanWatts, 4);
                        windows++;
                    }
                    cumulativeEnergy[slot] = energyAtSecond;
                }
                energyJoules += ((beforeWatts.Value + watts) / 2) * duration;
            }
            else
            {
                startSeconds = sample.ActiveSeconds;
                nextSecond = 1;
                energyJoules = 0;
                Array.Clear(cumulativeEnergy);
            }
        }

        // NP and IF use every available 30-second window. TSS additionally requires FTP and
        // keeps the existing total-coverage threshold used by activity details.
        if (windows == 0) return new(null, null, null);
        var normalizedPower = Math.Pow(fourthPowerSum / windows, 0.25);
        var intensityFactor = snapshot.FtpWatts is > 0 ? normalizedPower / snapshot.FtpWatts.Value : (double?)null;
        var allowedGapSeconds = recording.Import is null
            ? Fitness.FitnessParameters.RecordedPowerGapSeconds
            : Math.Max(Fitness.FitnessParameters.RecordedPowerGapSeconds,
                snapshot.ActiveSeconds * Fitness.FitnessParameters.ImportedPowerGapShare);
        double? trainingStressScore = intensityFactor is { } factor && snapshot.ActiveSeconds - covered <= allowedGapSeconds
            ? snapshot.ActiveSeconds / 3600 * Math.Pow(factor, 2) * 100
            : null;
        return new(normalizedPower, intensityFactor, trainingStressScore);
    }
}
