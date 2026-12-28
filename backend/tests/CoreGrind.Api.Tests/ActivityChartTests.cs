using CoreGrind.Core.Activities;
using CoreGrind.Core.Workouts;

namespace CoreGrind.Api.Tests;

public sealed class ActivityChartTests
{
    [Theory]
    [InlineData(200d, "watts", 200d)]
    [InlineData(null, "ftp", 1)]
    public void Ramp_uses_saved_intensity_and_uses_ratios_when_ftp_is_unavailable(double? ftp, string unit, double scale)
    {
        var record = ActivityFitTests.Recording(false);
        var snapshot = record.Snapshot;
        var workout = snapshot.Workout!;
        var ramp = workout.Sequence![0] with
        {
            Type = "ramp", Power = new TargetShape(Unit: "ftp", Start: 0.5, End: 1),
        };
        var profile = ActivityChart.FromRecording(record with
        {
            Snapshot = snapshot with
            {
                Workout = workout with { Sequence = [ramp] }, FtpWatts = ftp, ActiveSeconds = 45, IntensityPercent = 120,
                Events = [snapshot.Events[0], new("intensity", 30, snapshot.StartedAtUtc!.Value.AddSeconds(30), IntensityPercent: 120)],
            },
        }).Profile!;
        Assert.Equal(unit, profile.Unit);
        Assert.Equal([0d, 30, 45], profile.Segments.Select(segment => segment.Start));
        Assert.Equal(0.75 * scale, profile.Segments[0].B!.Value, 8);
        Assert.Equal(0.9 * scale, profile.Segments[1].A!.Value, 8);
        Assert.Equal(1.05 * scale, profile.Segments[2].A!.Value, 8);
        Assert.Equal(1.2 * scale, profile.Segments[2].B!.Value, 8);
        Assert.Equal(ftp.HasValue ? 1 : (int?)null, profile.Segments[0].Zone);
    }

    [Fact]
    public void Standalone_ride_bounds_traces_and_preserves_observed_endpoints_and_maximum()
    {
        var record = ActivityFitTests.Recording(false);
        var samples = Enumerable.Range(0, 1500).Select(index => new ActivitySample
        {
            SourceId = "owner-source", ContinuityId = "owner-continuity", ActiveSeconds = index / 30d,
            ObservedAtUtc = record.Snapshot.StartedAtUtc!.Value.AddSeconds(index / 30d),
            PowerWatts = index == 1 ? 2000 : index == 1499 ? null : index,
            HeartRateBpm = null, CadenceRpm = null,
        }).ToArray();
        var chart = ActivityChart.FromRecording(record with
        {
            Snapshot = record.Snapshot with { Workout = null },
            Telemetry = new(1, [new("owner-source", "Owner sensor", "physical", ["powerWatts"])], [], samples),
        });
        Assert.Null(chart.Profile);
        Assert.Empty(chart.HeartRate.Points);
        Assert.Empty(chart.Cadence.Points);
        Assert.InRange(chart.Power.Points.Length, 2, 600);
        Assert.Equal(new ActivityChartPoint(0, 0), chart.Power.Points[0]);
        Assert.Equal(new ActivityChartPoint(1498 / 30d, 1498), chart.Power.Points[^1]);
        Assert.Equal(2000, chart.Power.Maximum);
        Assert.Equal(0, chart.Power.Minimum);
        Assert.Equal(0, chart.HeartRate.Minimum);
        Assert.False(chart.Power.ShowLatest);
    }
}
