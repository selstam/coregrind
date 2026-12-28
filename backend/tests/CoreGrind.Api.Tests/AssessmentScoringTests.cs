using CoreGrind.Core.Activities;
using CoreGrind.Core.Workouts;

namespace CoreGrind.Api.Tests;

/// <summary>Scoring of the Baseline Test and the Power Profile Test (ADR 0043) with synthetic recordings.</summary>
public class AssessmentScoringTests
{
    private static WorkoutStep Step(int seconds, int watts, string? ergMode = null, HeartRateLimit? limit = null) => new()
    {
        Id = Guid.NewGuid().ToString(), Name = "Step", Type = "steady", DurationSeconds = seconds,
        Power = new("watts", Target: watts), ErgMode = ergMode, HeartRateLimit = limit,
    };

    private static ActivitySample Sample(DateTimeOffset start, string source, int second, double? watts, double? bpm) => new()
    {
        SourceId = source, ContinuityId = source, ActiveSeconds = second, ObservedAtUtc = start.AddSeconds(second),
        PowerWatts = watts, HeartRateBpm = bpm, CadenceRpm = null,
    };

    private static ActivityRecording Ride(ActivityRecording fixture, WorkoutDocument workout, int seconds,
        Func<int, int> watts, Func<int, double?>? bpm = null, ActivityEvent[]? events = null, RampEnd? rampEnd = null)
    {
        var start = fixture.Snapshot.StartedAtUtc!.Value;
        var samples = Enumerable.Range(0, seconds + 1).Select(s => Sample(start, "meter", s, watts(s), null));
        if (bpm is not null)
            samples = samples.Concat(Enumerable.Range(0, seconds + 1)
                .Where(s => bpm(s) is not null).Select(s => Sample(start, "strap", s, null, bpm(s))));
        return fixture with
        {
            Snapshot = fixture.Snapshot with
            {
                Workout = workout, ActiveSeconds = seconds, Status = "completed", RampEnd = rampEnd,
                Events = [.. fixture.Snapshot.Events, .. events ?? []],
            },
            Telemetry = new(1,
                [new("meter", "Test meter", "physical", ["powerWatts"]), new("strap", "Test strap", "physical", ["heartRateBpm"])],
                [], samples.ToArray()),
        };
    }

    private static WorkoutDocument Baseline(ActivityRecording fixture)
    {
        var ramp = Enumerable.Range(0, 28).Select(step => Step(60, 100 + step * 20)).ToArray();
        var limited = Step(1200, 200, "on", new("sessionMaximum", 0.9));
        return fixture.Snapshot.Workout! with
        {
            Sequence = [Step(60, 60), .. ramp, Step(120, 100), limited],
            CoreGrindFtpTest = new("baseline", 1, ramp.Select(s => s.Id!).ToArray(), true, limited.Id),
        };
    }

    // Warm-up 0–60, ramp from 60; the ramp ends at 175, so recovery runs 175–295 and the limited effort 295–1495.
    private static int BaselinePower(int second) =>
        second <= 60 ? 60 : second <= 120 ? 180 : second <= 175 ? 200 : second <= 295 ? 100 : 210;

    [Fact]
    public void Baseline_scores_the_ramp_and_the_end_of_the_heart_rate_limited_effort()
    {
        var fixture = ActivityFitTests.Recording(false);
        var workout = Baseline(fixture);
        var recording = Ride(fixture, workout, 1495, BaselinePower,
            second => second < 175 ? 120 + second * 60.0 / 175 : second <= 295 ? 130 : 160,
            rampEnd: new(175, "pedalStop"));

        var result = FtpAssessmentRules.Evaluate(recording, workout, 200)!;

        Assert.Equal("baseline", result.Method);
        Assert.Equal("result", result.State);
        Assert.Equal(149, result.ProposedWatts);
        var heartRate = result.HeartRate!;
        Assert.Null(heartRate.Reason);
        Assert.Equal(895, heartRate.StartSeconds);
        Assert.Equal(1495, heartRate.EndSeconds);
        Assert.Equal(120 + 174 * 60.0 / 175, heartRate.PeakBpm!.Value, 6);
        Assert.Equal(160, heartRate.ThresholdBpm!.Value, 6);
        Assert.Equal(210, heartRate.AverageWatts!.Value, 6);
        Assert.Equal(210, heartRate.FtpWatts);
    }

    [Fact]
    public void Baseline_keeps_the_ramp_result_without_heart_rate()
    {
        var fixture = ActivityFitTests.Recording(false);
        var workout = Baseline(fixture);
        var recording = Ride(fixture, workout, 1495, BaselinePower, rampEnd: new(175, "pedalStop"));

        var result = FtpAssessmentRules.Evaluate(recording, workout, 200)!;

        Assert.Equal(149, result.ProposedWatts);
        Assert.Null(result.HeartRate!.ThresholdBpm);
        Assert.Null(result.HeartRate.PeakBpm);
        Assert.Equal("The heart-rate-limited effort needs continuous heart rate.", result.HeartRate.Reason);
    }

    private static (WorkoutDocument Workout, Func<int, int> Power) PowerProfile(ActivityRecording fixture)
    {
        WorkoutStep Effort(int seconds) => Step(seconds, 300, "off");
        var efforts = new[] { Effort(10), Effort(10), Effort(300), Effort(1200), Effort(60) };
        var workout = fixture.Snapshot.Workout! with
        {
            Sequence =
            [
                Step(60, 100, "on"), efforts[0], Step(60, 100, "on"), efforts[1], Step(60, 100, "on"), efforts[2],
                Step(60, 100, "on"), efforts[3], Step(60, 100, "on"), efforts[4], Step(60, 100, "on"),
            ],
            CoreGrindFtpTest = new("power-profile", 1, efforts.Select(e => e.Id!).ToArray()),
        };
        // Sprints 60–70 and 130–140, 5 minutes 200–500, 20 minutes 560–1760, 1 minute 1820–1880.
        static int Power(int s) => s is >= 60 and <= 70 ? 800 : s is >= 130 and <= 140 ? 900 :
            s is >= 200 and <= 500 ? 350 : s is >= 560 and <= 1760 ? 260 : s is >= 1820 and <= 1880 ? 500 : 100;
        return (workout, new Func<int, int>(Power));
    }

    private static ActivityEvent Erg(ActivityRecording fixture, bool on, double seconds) =>
        new(on ? "ergOn" : "ergOff", seconds, fixture.Snapshot.StartedAtUtc!.Value.AddSeconds(seconds));

    private static ActivityEvent[] ErgOffDuringEfforts(ActivityRecording fixture) =>
        new[] { (0, 60), (71, 130), (141, 200), (501, 560), (1761, 1820), (1881, 0) }
            .SelectMany(pair => pair.Item2 == 0
                ? new[] { Erg(fixture, true, pair.Item1) }
                : new[] { Erg(fixture, true, pair.Item1), Erg(fixture, false, pair.Item2 + 1) })
            .ToArray();

    [Fact]
    public void Power_profile_scores_each_effort_and_proposes_ftp_from_twenty_minutes()
    {
        var fixture = ActivityFitTests.Recording(false);
        var (workout, power) = PowerProfile(fixture);
        var recording = Ride(fixture, workout, 1940, power, events: ErgOffDuringEfforts(fixture));

        var result = FtpAssessmentRules.Evaluate(recording, workout, 200)!;

        Assert.Equal("power-profile", result.Method);
        Assert.Equal("result", result.State);
        Assert.Equal(247, result.ProposedWatts);
        Assert.Equal("manual", result.TrainerMode);
        var points = result.Profile!.ToDictionary(p => p.DurationSeconds);
        Assert.Equal(new[] { 5, 60, 300, 1200 }, points.Keys.Order());
        Assert.Equal(900, points[5].Effort!.AverageWatts, 6);
        Assert.Equal(500, points[60].Effort!.AverageWatts, 6);
        Assert.Equal(350, points[300].Effort!.AverageWatts, 6);
        Assert.Equal(260, points[1200].Effort!.AverageWatts, 6);
    }

    [Fact]
    public void Power_profile_efforts_with_erg_on_do_not_count_but_the_others_do()
    {
        var fixture = ActivityFitTests.Recording(false);
        var (workout, power) = PowerProfile(fixture);
        var events = ErgOffDuringEfforts(fixture).Append(Erg(fixture, true, 900)).Append(Erg(fixture, false, 901))
            .OrderBy(e => e.ActiveSeconds).ToArray();
        var recording = Ride(fixture, workout, 1940, power, events: events);

        var result = FtpAssessmentRules.Evaluate(recording, workout, 200)!;

        Assert.Null(result.ProposedWatts);
        Assert.Equal("result", result.State);
        var points = result.Profile!.ToDictionary(p => p.DurationSeconds);
        Assert.Null(points[1200].Effort);
        Assert.Equal("ERG was on during the effort.", points[1200].Reason);
        Assert.Equal(350, points[300].Effort!.AverageWatts, 6);
    }
}
