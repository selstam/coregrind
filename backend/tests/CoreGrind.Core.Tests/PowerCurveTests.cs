using System.Text.Json;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Fitness;

namespace CoreGrind.Core.Tests;

public class PowerCurveTests
{
    private static readonly DateTimeOffset Start = new(2026, 12, 2, 10, 0, 0, TimeSpan.Zero);

    // 600 s at 200 W, 60 s at 400 W, 300 s at 150 W, one reading per second.
    private static double[] Blocks() =>
        [.. Enumerable.Repeat(200d, 600), .. Enumerable.Repeat(400d, 60), .. Enumerable.Repeat(150d, 300)];

    [Fact]
    public void Finds_the_best_average_for_each_duration_the_ride_covers()
    {
        var curve = PowerCurve.Calculate(Ride(Blocks())).ToDictionary(point => point.DurationSeconds);

        Assert.Equal(400, curve[5].AverageWatts, 6);
        Assert.InRange(curve[5].StartSeconds, 600, 654);
        Assert.InRange(curve[60].AverageWatts, 397.5, 400);
        Assert.InRange(curve[600].AverageWatts, 219.5, 220.5);
        Assert.False(curve.ContainsKey(1200));
        Assert.True(curve[5].AverageWatts >= curve[60].AverageWatts);
        Assert.True(curve[60].AverageWatts >= curve[600].AverageWatts);
    }

    [Fact]
    public void Counts_power_ridden_in_erg()
    {
        var ride = Ride(Blocks(), [new("ergOn", 590, Start.AddSeconds(590)), new("ergOff", 670, Start.AddSeconds(670))]);

        Assert.Equal(PowerCurve.Calculate(Ride(Blocks())).Select(point => point.AverageWatts),
            PowerCurve.Calculate(ride).Select(point => point.AverageWatts));
        Assert.Equal(400, PowerCurve.Calculate(ride).Single(point => point.DurationSeconds == 5).AverageWatts, 6);
    }

    [Fact]
    public void A_pause_splits_continuous_power()
    {
        var ride = Ride(Enumerable.Repeat(300d, 600).ToArray(),
            [new("pause", 300, Start.AddSeconds(300)), new("resume", 300, Start.AddSeconds(330))]);
        var curve = PowerCurve.Calculate(ride, [299, 300]);

        Assert.Equal(299, Assert.Single(curve).DurationSeconds);
    }

    [Fact]
    public void Ignores_virtual_power()
    {
        Assert.Empty(PowerCurve.Calculate(Ride(Blocks(), kind: "virtual")));
    }

    [Fact]
    public void Stored_curve_round_trips()
    {
        var curve = PowerCurve.Calculate(Ride(Blocks()));
        Assert.Equal(curve, ActivityFitnessMetrics.ReadCurve(ActivityFitnessMetrics.WriteCurve(curve)));
        Assert.Empty(ActivityFitnessMetrics.ReadCurve(null));
    }

    [Fact]
    public void Imported_rides_allow_small_gaps_in_power_for_training_load()
    {
        // Ten one-second gaps, as a device that stops often can leave at each timer stop.
        var ride = Ride(Enumerable.Repeat(250d, 1200).ToArray(), gapsEverySeconds: 100);
        ride = ride with { Snapshot = ride.Snapshot with { FtpWatts = 250 } };

        Assert.Null(ActivityTrainingLoad.TrainingStressScore(ride));
        var imported = ride with { Import = new("fit", new string('a', 64), null) };
        Assert.NotNull(ActivityTrainingLoad.TrainingStressScore(imported));
    }

    internal static ActivityRecording Ride(double[] watts, ActivityEvent[]? events = null, string kind = "physical",
        int? gapsEverySeconds = null)
    {
        var id = Guid.NewGuid();
        var seconds = watts.Length - 1;
        var samples = watts.Select((value, second) => new ActivitySample
            {
                SourceId = "meter",
                ObservedAtUtc = Start.AddSeconds(second),
                ActiveSeconds = second,
                ContinuityId = gapsEverySeconds is { } every ? $"c{second / every}" : "c",
                PowerWatts = value,
                HeartRateBpm = null,
                CadenceRpm = null,
            })
            .ToArray();
        return new ActivityRecording
        {
            Id = id,
            OwnerId = "test-rider",
            Name = "Power curve",
            Notes = "",
            Rpe = null,
            Mode = "sensors",
            Preferences = JsonSerializer.SerializeToElement(new { }),
            Telemetry = new(1, [new("meter", "Power meter", kind, ["powerWatts"])], [], samples),
            Snapshot = new()
            {
                SchemaVersion = 1,
                Id = id,
                OwnerId = "test-rider",
                WorkoutId = null,
                WorkoutRevision = null,
                Workout = null,
                FtpWatts = null,
                WeightKg = null,
                Status = "completed",
                PauseReason = null,
                ActiveSeconds = seconds,
                IntensityPercent = 100,
                InitialIntensityPercent = 100,
                PreparedAtUtc = Start,
                StartedAtUtc = Start,
                EndedAtUtc = Start.AddSeconds(seconds),
                UpdatedAtUtc = Start.AddSeconds(seconds),
                Events = [new("start", 0, Start), .. (events ?? Array.Empty<ActivityEvent>()),
                    new("complete", seconds, Start.AddSeconds(seconds))],
                DeliveredPromptKeys = [],
                TelemetrySamples = [],
                ControlMode = "manual",
                SyncState = "pending",
            },
        };
    }
}
