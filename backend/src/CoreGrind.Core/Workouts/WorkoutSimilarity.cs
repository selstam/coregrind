namespace CoreGrind.Core.Workouts;

public readonly record struct WorkoutSimilarityMetrics(double DurationSeconds, double? IntensityFactor, string? Difficulty);

// CoreGrind Hub ADR 0005 defines this ordering for a pool already filtered by focus.
public static class WorkoutSimilarity
{
    public static (bool MissingIntensity, double Score) Rank(WorkoutSimilarityMetrics target, WorkoutSimilarityMetrics candidate)
    {
        static double RelativeDifference(double value, double desired) =>
            Math.Abs(value - desired) / (desired > 0 ? desired : 1);
        static int Difficulty(string? value) => value switch { "easy" => 0, "hard" => 2, _ => 1 };

        var duration = RelativeDifference(candidate.DurationSeconds, target.DurationSeconds);
        var intensity = target.IntensityFactor is double expected && candidate.IntensityFactor is double actual
            ? RelativeDifference(actual, expected) : 0;
        var difficulty = target.Difficulty is null ? 0
            : Math.Abs(Difficulty(target.Difficulty) - Difficulty(candidate.Difficulty)) / 2d;
        return (target.IntensityFactor.HasValue && !candidate.IntensityFactor.HasValue,
            duration + 0.5 * intensity + 0.25 * difficulty);
    }
}
