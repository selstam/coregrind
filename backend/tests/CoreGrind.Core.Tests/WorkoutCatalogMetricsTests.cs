using CoreGrind.Core.Workouts;

namespace CoreGrind.Core.Tests;

public sealed class WorkoutCatalogMetricsTests
{
    [Fact]
    public void Estimates_use_the_viewers_ftp_and_unavailable_values_stay_null()
    {
        var interval = new WorkoutStep { Id = "steady", Type = "steady", DurationSeconds = 60,
            Power = new TargetShape("watts", Target: 150) };
        var workout = new CompiledWorkout(60, [new CompiledOccurrence("steady", "steady", null, null, 0, false, 0, interval)]);
        var estimate = WorkoutCatalogMetrics.Estimate(workout, 200);
        Assert.Equal(0.75, estimate.IntensityFactor!.Value, precision: 10);
        Assert.Equal(0.9375, estimate.TrainingStressScore!.Value, precision: 10);
        Assert.Null(WorkoutCatalogMetrics.Estimate(workout, null).IntensityFactor);
    }
}
