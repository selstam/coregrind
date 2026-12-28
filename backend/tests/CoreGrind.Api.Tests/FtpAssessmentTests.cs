using CoreGrind.Core.Activities;
using CoreGrind.Core.Workouts;

namespace CoreGrind.Api.Tests;

public class FtpAssessmentTests
{
    [Theory]
    [InlineData(250, 255, true)]
    [InlineData(100, 103, true)]
    [InlineData(200, 204, false)]
    [InlineData(200, 200, false)]
    public void Increase_threshold_accepts_either_boundary(int current, int proposed, bool expected) =>
        Assert.Equal(expected, FtpAssessmentRules.Qualifies(proposed, current));

    [Theory]
    [InlineData("physical")]
    [InlineData("virtual")]
    public void Ramp_scores_off_target_steps_and_uses_a_rolling_minute_before_free_spin(string sourceKind)
    {
        var fixture = ActivityFitTests.Recording(false);
        var template = fixture.Snapshot.Workout! with
        {
            Sequence = [Step(60, 60), .. Enumerable.Range(0, 28).Select(step => Step(60, 100 + step * 20))],
        };
        template = template with { CoreGrindFtpTest = new("ftp-ramp", 1, template.Sequence.Skip(1).Select(s => s.Id!).ToArray(), true) };
        var recording = WithPower(fixture, 240, second =>
            second <= 60 ? 60 : second <= 120 ? 180 : second <= 175 ? 200 : 450, sourceKind);
        recording = recording with
        {
            Snapshot = recording.Snapshot with
            {
                Workout = template, Status = "endedEarly", RampEnd = new(175, "pedalStop"),
            }
        };

        var result = FtpAssessmentRules.Evaluate(recording, template, 200)!;
        Assert.Equal(149, result.ProposedWatts);
        Assert.Equal(115, result.Effort!.StartSeconds);
        Assert.Equal(175, result.Effort.EndSeconds);
        Assert.Equal(sourceKind, result.Effort.SourceKind);

        var telemetry = recording.Telemetry!;
        var gap = recording with { Telemetry = telemetry with { Samples = telemetry.Samples.Where(s => s.ActiveSeconds is < 150 or > 154).ToArray() } };
        Assert.Equal("invalid", FtpAssessmentRules.Evaluate(gap, template, 200)!.State);
        var dropout = recording with { Snapshot = recording.Snapshot with { FtpControlFailed = true } };
        Assert.Equal("invalid", FtpAssessmentRules.Evaluate(dropout, template, 200)!.State);
    }

    [Fact]
    public void Ordinary_rides_prefer_a_full_hour_and_require_confirmation_for_twenty_minutes()
    {
        var fixture = ActivityFitTests.Recording(false);
        var hour = WithPower(fixture, 3600, _ => 220);
        var result = FtpAssessmentRules.Evaluate(hour, null, 200)!;
        Assert.Equal("hour", result.Method);
        Assert.Equal(220, result.ProposedWatts);
        var shortEffort = WithPower(fixture, 1200, _ => 220);
        var confirmation = FtpAssessmentRules.Evaluate(shortEffort, null, 200)!;
        Assert.Equal("confirm", confirmation.State);
        Assert.Equal(209, confirmation.ProposedWatts);
        var withZero = WithPower(fixture, 1200, second => second == 600 ? 0 : 220);
        Assert.Equal(220 - 220.0 / 1200, FtpAssessmentRules.Evaluate(withZero, null, 200)!.Effort!.AverageWatts, 8);
        var telemetry = shortEffort.Telemetry!;
        var virtualOnly = shortEffort with { Telemetry = telemetry with { Sources = [telemetry.Sources[0] with { Kind = "virtual" }] } };
        var virtualConfirmation = FtpAssessmentRules.Evaluate(virtualOnly, null, 200)!;
        Assert.Equal("confirm", virtualConfirmation.State);
        Assert.Equal(209, virtualConfirmation.ProposedWatts);
        Assert.Equal("virtual", virtualConfirmation.Effort!.SourceKind);
    }

    private static WorkoutStep Step(int seconds, int watts) => new()
    {
        Id = Guid.NewGuid().ToString(), Name = "Step", Type = "steady", DurationSeconds = seconds, Power = new("watts", Target: watts)
    };

    private static ActivityRecording WithPower(ActivityRecording fixture, int seconds, Func<int, int> value,
        string sourceKind = "physical")
    {
        var start = fixture.Snapshot.StartedAtUtc!.Value;
        return fixture with
        {
            Snapshot = fixture.Snapshot with { ActiveSeconds = seconds },
            Telemetry = new(1, [new("meter", "Test meter", sourceKind, ["powerWatts"])], [],
                Enumerable.Range(0, seconds + 1).Select(second => new ActivitySample
                {
                    SourceId = "meter", ContinuityId = "continuous", ActiveSeconds = second, ObservedAtUtc = start.AddSeconds(second),
                    PowerWatts = value(second), CadenceRpm = null, HeartRateBpm = null
                }).ToArray())
        };
    }
}
