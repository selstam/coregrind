using System.Text.Json;
using CoreGrind.Api.Activities;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Workouts;
using Dynastream.Fit;

namespace CoreGrind.Api.Tests;

public class ActivityFitTests
{
    [Fact]
    public void ExportsTheFullWorkoutSpanWhenTheFinalReadingIsEarly()
    {
        const int seconds = 90 * 60;
        var fixture = Recording(true);
        var snapshot = fixture.Snapshot;
        var start = snapshot.StartedAtUtc!.Value.AddMilliseconds(200);
        var end = start.AddSeconds(seconds);
        var workout = snapshot.Workout!;
        var sample = fixture.Telemetry!.Samples[0] with
        {
            ObservedAtUtc = end.AddSeconds(-1),
            ActiveSeconds = seconds - 1
        };
        var completed = fixture with
        {
            Snapshot = snapshot with
            {
                StartedAtUtc = start, EndedAtUtc = end, UpdatedAtUtc = end, ActiveSeconds = seconds,
                Workout = workout with { Sequence = [workout.Sequence![0] with { DurationSeconds = seconds }] },
                Events = [new("start", 0, start), new("complete", seconds, end)]
            },
            Telemetry = fixture.Telemetry with { Samples = [sample] },
            VirtualDistance = null
        };
        using var fit = new MemoryStream(ActivityFit.Generate(completed));
        var decoder = new Decode();
        var records = new List<RecordMesg>();
        SessionMesg? session = null;
        decoder.MesgEvent += (_, args) =>
        {
            if (args.mesg.Num == MesgNum.Record) records.Add(new RecordMesg(args.mesg));
            if (args.mesg.Num == MesgNum.Session) session = new SessionMesg(args.mesg);
        };
        Assert.True(decoder.Read(fit));
        Assert.Equal(seconds, (records[^1].GetTimestamp().GetDateTime() - records[0].GetTimestamp().GetDateTime()).TotalSeconds);
        Assert.Equal(0f, Assert.Single(records, HasMeasuredSpeed).GetSpeed());
        Assert.All(new[] { records[0], records[^1] }, AssertTimingMarker);
        Assert.Equal(seconds, session!.GetTotalTimerTime());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ExportsAFreeRideAsOneLapWithAvailableTelemetry(bool includesSensors)
    {
        var fixture = Recording(true);
        var snapshot = fixture.Snapshot;
        var start = snapshot.StartedAtUtc!.Value;
        var end = start.AddSeconds(95);
        var activity = fixture with
        {
            Name = "Free ride",
            Snapshot = snapshot with
            {
                Workout = null, ActiveSeconds = 75, EndedAtUtc = end, UpdatedAtUtc = end,
                Events = [new("start", 0, start), new("pause", 30, start.AddSeconds(30),
                    PauseReason: includesSensors ? "autoPause" : "manual"),
                    new("resume", 30, start.AddSeconds(50)), new("complete", 75, end)]
            },
            VirtualDistance = includesSensors ? fixture.VirtualDistance : null,
            Telemetry = includesSensors ? fixture.Telemetry : null
        };
        var restored = ActivityRules.Read(ActivityRules.Write(activity));
        Assert.Null(restored.Snapshot.Workout);
        ActivityRules.Validate(restored, restored.OwnerId, restored.Id);
        Assert.Equal(includesSensors ? "autoPause" : "manual", restored.Snapshot.Events[1].PauseReason);
        var invalid = restored with { Snapshot = restored.Snapshot with { WorkoutId = Guid.NewGuid(), WorkoutRevision = 1 } };
        Assert.Throws<ArgumentException>(() => ActivityRules.Validate(invalid, invalid.OwnerId, invalid.Id));

        using var fit = new MemoryStream(ActivityFit.Generate(restored));
        var decoder = new Decode();
        var laps = new List<LapMesg>();
        var records = new List<RecordMesg>();
        decoder.MesgEvent += (_, args) =>
        {
            if (args.mesg.Num == MesgNum.Lap) laps.Add(new LapMesg(args.mesg));
            if (args.mesg.Num == MesgNum.Record) records.Add(new RecordMesg(args.mesg));
        };
        Assert.True(decoder.Read(fit));
        var lap = Assert.Single(laps);
        Assert.Equal(75f, lap.GetTotalTimerTime());
        Assert.Equal(95f, lap.GetTotalElapsedTime());
        Assert.Equal(includesSensors ? 5f : null, lap.GetTotalDistance());
        if (includesSensors)
            Assert.Equal(new float?[] { 0f, 10f }, records.Select(record => record.GetSpeed()));
        else
        {
            var marker = Assert.Single(records);
            AssertTimingMarker(marker);
        }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ExportsRecordedSpeedAndSavedDistance(bool includesSpeed)
    {
        var activity = Recording(includesSpeed);
        var recordingJson = ActivityRules.Write(activity);
        var restored = ActivityRules.Read(recordingJson);
        ActivityRules.Validate(restored, restored.OwnerId, restored.Id);

        var export = ActivityFit.Generate(restored);
        Assert.False(ActivityFit.NeedsDistanceStream(export));
        using var fit = new MemoryStream(export);
        var decoder = new Decode();
        var records = new List<RecordMesg>();
        SessionMesg? session = null;
        decoder.MesgEvent += (_, args) =>
        {
            if (args.mesg.Num == MesgNum.Record) records.Add(new RecordMesg(args.mesg));
            if (args.mesg.Num == MesgNum.Session) session = new SessionMesg(args.mesg);
        };
        Assert.True(decoder.Read(fit));

        Assert.NotNull(session);
        Assert.Equal(5f, session.GetTotalDistance());
        if (includesSpeed)
        {
            Assert.Equal(5f, session.GetAvgSpeed());
            Assert.Equal(10f, session.GetMaxSpeed());
            var readings = records.Where(HasMeasuredSpeed).ToArray();
            Assert.Equal(new float?[] { 0f, 10f }, readings.Select(record => record.GetSpeed()));
            Assert.Equal(new float?[] { 0f, 10f }, readings.Select(record => record.GetEnhancedSpeed()));
            Assert.Equal(new float?[] { 0f, 5f }, readings.Select(record => record.GetDistance()));
            Assert.All(restored.Telemetry!.Sources, source => Assert.Equal("virtual", source.Kind));
        }
        else
        {
            Assert.DoesNotContain("speedMetersPerSecond", recordingJson);
            Assert.Null(session.GetAvgSpeed());
            Assert.All(records, AssertTimingMarker);
        }
    }

    [Theory]
    [InlineData(40d, 40f)]
    [InlineData(30d, 30f)]
    [InlineData(55d, 55f)]
    [InlineData(null, 40f)]
    public void AccumulatesOnlyCoveredDistanceAndDividesItBetweenLaps(double? savedMeters, float sessionMeters)
    {
        var activity = Recording(true);
        var snapshot = activity.Snapshot;
        var template = activity.Telemetry!.Samples[0];
        var start = snapshot.StartedAtUtc!.Value;
        ActivitySample At(double second, double speed, string continuity) =>
            template with
            {
                ActiveSeconds = second,
                ObservedAtUtc = start.AddSeconds(second),
                SpeedMetersPerSecond = speed,
                ContinuityId = continuity
            };
        var speedSamples = new[]
        {
            At(29, 10, "first"),
            At(31, 10, "first"),
            At(42, 20, "reconnected"),
            At(43, 20, "reconnected"),
            At(45, 20, "resumed")
        };
        var workout = snapshot.Workout!;
        var firstStep = workout.Sequence![0] with { DurationSeconds = 30 };
        var secondStep = firstStep with { Id = "00000000-0000-4000-8000-000000000002" };
        var completed = activity with
        {
            Snapshot = snapshot with { Workout = workout with { Sequence = [firstStep, secondStep] } },
            Telemetry = activity.Telemetry with { Samples = speedSamples },
            VirtualDistance = savedMeters is { } meters
                ? new() { CalculationVersion = 1, DistanceMeters = meters, CoveredSeconds = 3 }
                : null
        };

        using var fit = new MemoryStream(ActivityFit.Generate(completed));
        var decoder = new Decode();
        var distances = new List<float?>();
        var laps = new List<float?>();
        float? total = null;
        decoder.MesgEvent += (_, args) =>
        {
            if (args.mesg.Num == MesgNum.Record)
            {
                var record = new RecordMesg(args.mesg);
                if (HasMeasuredSpeed(record)) distances.Add(record.GetDistance());
                if (record.GetDistance() is { } distance && distance < uint.MaxValue / 100f) Assert.True(distance <= 40f);
            }
            if (args.mesg.Num == MesgNum.Lap) laps.Add(new LapMesg(args.mesg).GetTotalDistance());
            if (args.mesg.Num == MesgNum.Session) total = new SessionMesg(args.mesg).GetTotalDistance();
        };
        Assert.True(decoder.Read(fit));
        // Records and laps keep the sampled distance. The saved total, when present, is the session's.
        Assert.Equal(new float?[] { 0f, 20f, 20f, 40f, 40f }, distances);
        Assert.Equal(new float?[] { 10f, 30f }, laps);
        Assert.Equal(sessionMeters, total);
    }

    private static bool HasMeasuredSpeed(RecordMesg record) => record.GetSpeed() is not (null or ushort.MaxValue);

    private static void AssertTimingMarker(RecordMesg marker)
    {
        // The SDK can expand missing fields to the FIT invalid value.
        Assert.False(HasMeasuredSpeed(marker));
        Assert.True(marker.GetPower() is null or ushort.MaxValue);
        Assert.True(marker.GetDistance() is null or uint.MaxValue);
    }

    internal static ActivityRecording Recording(bool includesSpeed)
    {
        const string ownerId = "test-rider";
        const string speedSourceId = "coregrind-virtual-speed-v1";
        var id = Guid.NewGuid();
        var start = new DateTimeOffset(2026, 12, 2, 10, 0, 0, TimeSpan.Zero);
        var end = start.AddSeconds(60);
        ActivitySample Sample(double seconds, double speed) => new()
        {
            SourceId = speedSourceId,
            ObservedAtUtc = start.AddSeconds(seconds),
            ActiveSeconds = seconds,
            ContinuityId = "speed-continuity",
            PowerWatts = null,
            HeartRateBpm = null,
            CadenceRpm = null,
            SpeedMetersPerSecond = speed
        };
        return new()
        {
            Id = id,
            OwnerId = ownerId,
            Name = "Virtual speed test",
            Notes = "",
            Rpe = null,
            Mode = "sensors",
            Preferences = JsonSerializer.SerializeToElement(new { }),
            VirtualDistance = new() { CalculationVersion = 1, DistanceMeters = 5, CoveredSeconds = 1 },
            Telemetry = includesSpeed
                ? new(1, [new(speedSourceId, "Virtual speed sensor", "virtual", ["speedMetersPerSecond"])],
                    [], [Sample(1, 0), Sample(2, 10)])
                : null,
            Snapshot = new()
            {
                SchemaVersion = 1,
                Id = id,
                OwnerId = ownerId,
                WorkoutId = null,
                WorkoutRevision = null,
                Workout = new()
                {
                    SchemaVersion = 2,
                    DocumentType = "workout",
                    Name = "Virtual speed test",
                    Sport = "cycling",
                    BlockDefinitions = [],
                    Sequence = [new()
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
                PreparedAtUtc = start,
                StartedAtUtc = start,
                EndedAtUtc = end,
                UpdatedAtUtc = end,
                Events = [new("start", 0, start), new("complete", 60, end)],
                DeliveredPromptKeys = [],
                TelemetrySamples = [],
                ControlMode = "manual",
                SyncState = "pending"
            }
        };
    }
}
