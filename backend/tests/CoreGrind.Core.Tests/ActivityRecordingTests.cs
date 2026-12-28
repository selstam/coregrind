using System.Text.Json;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Workouts;

namespace CoreGrind.Core.Tests;

public class ActivityRecordingTests
{
    [Fact]
    public void WorkoutModeRoundTripsAndLegacyRecordOmitsIt()
    {
        var oldRecording = Recording();
        Assert.DoesNotContain("\"mode\"", ActivityRules.Write(oldRecording));
        Assert.Null(ActivityRules.Read(ActivityRules.Write(oldRecording)).Mode);

        var manual = oldRecording with { Mode = "manual" };
        var restored = ActivityRules.Read(ActivityRules.Write(manual));
        ActivityRules.Validate(restored, manual.OwnerId, manual.Id);
        Assert.Equal("manual", restored.Mode);
    }

    [Fact]
    public void ManualWorkoutRejectsSensorData()
    {
        var recording = Recording() with
        {
            Mode = "manual",
            Telemetry = new(1, [new("source", "Test strap", "physical", ["heartRateBpm"])], [], [])
        };
        var error = Assert.Throws<ArgumentException>(() =>
            ActivityRules.Validate(recording, recording.OwnerId, recording.Id));
        Assert.Contains("cannot contain sensor data", error.Message);
        ActivityRules.Validate(recording with { Mode = "sensors" }, recording.OwnerId, recording.Id);
    }

    [Fact]
    public void VirtualDistanceRoundTripsAndCoverageIsBoundedByActiveTime()
    {
        var oldRecording = Recording();
        Assert.DoesNotContain("\"virtualDistance\"", ActivityRules.Write(oldRecording));
        var recording = oldRecording with
        {
            Mode = "sensors",
            VirtualDistance = new() { CalculationVersion = 1, DistanceMeters = 126, CoveredSeconds = 12 }
        };
        var restored = ActivityRules.Read(ActivityRules.Write(recording));
        ActivityRules.Validate(restored, recording.OwnerId, recording.Id);
        Assert.Equal(recording.VirtualDistance, restored.VirtualDistance);
        var invalid = recording with { VirtualDistance = recording.VirtualDistance with { CoveredSeconds = 61 } };
        Assert.Throws<ArgumentException>(() => ActivityRules.Validate(invalid, recording.OwnerId, recording.Id));
    }

    private static ActivityRecording Recording()
    {
        var id = Guid.NewGuid();
        var time = new DateTimeOffset(2026, 12, 2, 10, 0, 0, TimeSpan.Zero);
        return new ActivityRecording
        {
            Id = id,
            OwnerId = "test-rider",
            Name = "Example workout",
            Notes = "",
            Rpe = null,
            Preferences = JsonSerializer.SerializeToElement(new { }),
            Snapshot = new ActivitySnapshot
            {
                SchemaVersion = 1,
                OwnerId = "test-rider",
                Id = id,
                WorkoutId = null,
                WorkoutRevision = null,
                Workout = new WorkoutDocument
                {
                    SchemaVersion = 2,
                    DocumentType = "workout",
                    Name = "Example workout",
                    Sport = "cycling",
                    BlockDefinitions = [],
                    Sequence = [new WorkoutStep
                    {
                        Id = "00000000-0000-4000-8000-000000000001",
                        Type = "steady",
                        Name = "Steady",
                        DurationSeconds = 60,
                        Power = new TargetShape(Unit: "ftp", Target: 0.7)
                    }]
                },
                FtpWatts = null,
                WeightKg = null,
                Status = "completed",
                PauseReason = null,
                ActiveSeconds = 60,
                IntensityPercent = 100,
                InitialIntensityPercent = 100,
                PreparedAtUtc = time,
                StartedAtUtc = time,
                EndedAtUtc = time.AddSeconds(60),
                UpdatedAtUtc = time.AddSeconds(60),
                Events = [new("start", 0, time), new("complete", 60, time.AddSeconds(60))],
                DeliveredPromptKeys = [],
                TelemetrySamples = [],
                ControlMode = "manual",
                SyncState = "pending"
            }
        };
    }
}
