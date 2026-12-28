using CoreGrind.Core.Activities;
using CoreGrind.Core.Workouts;

namespace CoreGrind.Core.Tests;

public class TrainingStressScoreTests
{
    [Theory]
    [InlineData(3600, 1.0, 100)]
    [InlineData(1800, 0.8, 32)]
    [InlineData(5400, 0.7, 73.5)]
    public void Estimated_tss_uses_duration_and_intensity(double durationSeconds, double intensityFactor, double expected)
    {
        Assert.Equal(expected, WorkoutCatalogMetrics.EstimatedTss(durationSeconds, intensityFactor)!.Value, 9);
    }

    [Fact]
    public void Estimated_tss_preserves_existing_unavailable_and_edge_behaviour()
    {
        Assert.Null(WorkoutCatalogMetrics.EstimatedTss(3600, null));
        Assert.Equal(0, WorkoutCatalogMetrics.EstimatedTss(0, 1));
        Assert.Equal(0, WorkoutCatalogMetrics.EstimatedTss(3600, 0));
        Assert.Equal(144, WorkoutCatalogMetrics.EstimatedTss(3600, 1.2)!.Value, 9);
    }

    [Theory]
    [InlineData(3600, 1.0, 100)]
    [InlineData(1800, 0.8, 32)]
    [InlineData(5400, 0.7, 73.5)]
    public void Measured_tss_uses_duration_and_intensity(double durationSeconds, double intensityFactor, double expected)
    {
        var watts = Enumerable.Repeat(200 * intensityFactor, (int)durationSeconds + 1).ToArray();
        var ride = WithFtp(PowerCurveTests.Ride(watts), 200);

        Assert.Equal(expected, ActivityTrainingLoad.TrainingStressScore(ride)!.Value, 9);
    }

    [Fact]
    public void Measured_tss_returns_unavailable_without_valid_ftp_or_eligible_power()
    {
        var ride = PowerCurveTests.Ride(Enumerable.Repeat(200d, 61).ToArray());
        Assert.Null(ActivityTrainingLoad.TrainingStressScore(ride));
        Assert.Null(ActivityTrainingLoad.TrainingStressScore(WithFtp(ride, 0)));
        Assert.Null(ActivityTrainingLoad.TrainingStressScore(WithFtp(PowerCurveTests.Ride([200]), 200)));
        Assert.Null(ActivityTrainingLoad.TrainingStressScore(WithFtp(PowerCurveTests.Ride(Enumerable.Repeat(200d, 30).ToArray()), 200)));
    }

    [Fact]
    public void Normalized_power_does_not_require_ftp_and_intensity_factor_does()
    {
        var noFtp = ActivityTrainingLoad.Calculate(PowerCurveTests.Ride(Enumerable.Repeat(200d, 61).ToArray()));
        Assert.Equal(200, noFtp.NormalizedPower);
        Assert.Null(noFtp.IntensityFactor);
        Assert.Null(noFtp.TrainingStressScore);

        var withFtp = ActivityTrainingLoad.Calculate(WithFtp(PowerCurveTests.Ride(
            Enumerable.Repeat(200d, 61).ToArray()), 100));
        Assert.Equal(200, withFtp.NormalizedPower);
        Assert.Equal(2, withFtp.IntensityFactor);
        Assert.Equal(60d / 3600 * 4 * 100, withFtp.TrainingStressScore!.Value, 9);
    }

    [Fact]
    public void Normalized_power_and_intensity_factor_remain_available_when_tss_coverage_is_insufficient()
    {
        var metrics = ActivityTrainingLoad.Calculate(WithFtp(RideWithGap(3600, 100, 102.51), 200));

        Assert.NotNull(metrics.NormalizedPower);
        Assert.NotNull(metrics.IntensityFactor);
        Assert.Null(metrics.TrainingStressScore);
    }

    [Fact]
    public void Measured_tss_scores_observed_zero_and_enforces_native_gap_limit()
    {
        var zero = WithFtp(PowerCurveTests.Ride(Enumerable.Repeat(0d, 61).ToArray()), 200);
        Assert.Equal(0, ActivityTrainingLoad.TrainingStressScore(zero));

        var exactlyAtLimit = WithFtp(RideWithGap(3600, 100, 102.5), 200);
        Assert.NotNull(ActivityTrainingLoad.TrainingStressScore(exactlyAtLimit));
        var overLimit = WithFtp(RideWithGap(3600, 100, 102.51), 200);
        Assert.Null(ActivityTrainingLoad.TrainingStressScore(overLimit));
    }

    [Fact]
    public void Imported_rides_allow_two_percent_gap_but_reject_more()
    {
        var withinLimit = WithFtp(RideWithGap(5400, 100, 180), 200) with
        {
            Import = new("fit", new string('a', 64), null)
        };
        var overLimit = WithFtp(RideWithGap(5400, 100, 220), 200) with
        {
            Import = new("fit", new string('a', 64), null)
        };

        Assert.NotNull(ActivityTrainingLoad.TrainingStressScore(withinLimit));
        Assert.Null(ActivityTrainingLoad.TrainingStressScore(overLimit));
    }

    private static ActivityRecording WithFtp(ActivityRecording recording, double ftp) =>
        recording with { Snapshot = recording.Snapshot with { FtpWatts = ftp } };

    private static ActivityRecording RideWithGap(int activeSeconds, double gapStart, double gapEnd)
    {
        var recording = PowerCurveTests.Ride(Enumerable.Repeat(200d, activeSeconds + 1).ToArray());
        var samples = recording.Telemetry!.Samples
            .Where(sample => sample.ActiveSeconds <= gapStart || sample.ActiveSeconds > gapEnd)
            .ToList();
        if (gapEnd % 1 != 0)
        {
            var template = recording.Telemetry.Samples[(int)gapEnd];
            samples.Add(template with
            {
                ActiveSeconds = gapEnd,
                ObservedAtUtc = template.ObservedAtUtc.AddSeconds(gapEnd - template.ActiveSeconds)
            });
        }
        return recording with
        {
            Telemetry = recording.Telemetry with { Samples = samples.OrderBy(sample => sample.ActiveSeconds).ToArray() }
        };
    }
}
