using CoreGrind.Api.Activities;
using CoreGrind.Core.Activities;
using Dynastream.Fit;

namespace CoreGrind.Api.Tests;

public class ActivityFitImportTests
{
    [Fact]
    public void Decodes_active_segments_pauses_and_readings()
    {
        var ride = ActivityFitImport.Decode(FitFiles.Ride(FitFiles.Start, 150, _ => 200, pause: (60, 90), product: "Edge Test"));

        Assert.Equal(120, ride.ActiveSeconds);
        Assert.Equal(FitFiles.Start, ride.StartedAtUtc);
        Assert.Equal(FitFiles.Start.AddSeconds(150), ride.EndedAtUtc);
        Assert.Equal(new[] { "start", "pause", "resume", "complete" }, ride.Events.Select(e => e.Type));
        Assert.Equal(60, ride.Events[1].ActiveSeconds);
        Assert.Equal(FitFiles.Start.AddSeconds(90), ride.Events[2].AtUtc);
        Assert.Equal(122, ride.Samples.Length);
        var resumed = Assert.Single(ride.Samples, sample => sample.ObservedAtUtc == FitFiles.Start.AddSeconds(90));
        Assert.Equal(60, resumed.ActiveSeconds);
        Assert.Equal("fit-2", resumed.ContinuityId);
        Assert.Equal("fit-1", ride.Samples[0].ContinuityId);
        Assert.Equal(new[] { "powerWatts", "heartRateBpm", "cadenceRpm" }, ride.Metrics);
        Assert.Equal("Edge Test", ride.DeviceName);

        var recording = ActivityFitImport.ToRecording(ride, "rider", Guid.NewGuid(), new string('A', 64), 200, 87, "Europe/Stockholm");
        ActivityRules.Validate(recording, "rider", recording.Id);
        Assert.Equal("fit", recording.Import!.Format);
        Assert.Equal(120d / 3600 * 100, ActivityTrainingLoad.TrainingStressScore(recording)!.Value, 6);
        Assert.Equal(recording.Import, ActivityRules.Read(ActivityRules.Write(recording)).Import);
    }

    [Fact]
    public void Missing_readings_are_unavailable_not_zero()
    {
        var ride = ActivityFitImport.Decode(FitFiles.Ride(FitFiles.Start, 120,
            second => second % 2 == 0 ? (ushort)250 : null, heartRate: null));

        Assert.All(ride.Samples.Where(sample => sample.ActiveSeconds % 2 == 1), sample => Assert.Null(sample.PowerWatts));
        Assert.All(ride.Samples, sample => Assert.Null(sample.HeartRateBpm));
        Assert.DoesNotContain("heartRateBpm", ride.Metrics);
    }

    [Fact]
    public void Records_written_twice_for_one_second_are_merged()
    {
        var ride = ActivityFitImport.Decode(FitFiles.Ride(FitFiles.Start, 90, _ => 220, duplicateSeconds: true));

        Assert.Equal(91, ride.Samples.Length);
        Assert.All(ride.Samples, sample =>
        {
            Assert.Equal(220, sample.PowerWatts);
            Assert.Equal(8.5, sample.SpeedMetersPerSecond!.Value, 3);
        });
        Assert.Contains("speedMetersPerSecond", ride.Metrics);
    }

    [Fact]
    public void Without_timer_events_the_recorded_span_is_active()
    {
        var ride = ActivityFitImport.Decode(FitFiles.Ride(FitFiles.Start, 120, _ => 180, timers: false));

        Assert.Equal(120, ride.ActiveSeconds);
        Assert.Equal(new[] { "start", "complete" }, ride.Events.Select(e => e.Type));
    }

    [Fact]
    public void Rejects_files_that_cannot_be_imported()
    {
        Assert.Contains("not a FIT file", Reject("not a fit file"u8.ToArray()));
        var valid = FitFiles.Ride(FitFiles.Start, 120, _ => 200);
        var truncated = Reject(valid[..^10]);
        Assert.True(truncated.Contains("damaged") || truncated.Contains("could not be read"), truncated);
        Assert.Contains("cycling", Reject(FitFiles.Ride(FitFiles.Start, 120, _ => 200, sport: Sport.Running)));
        Assert.Contains("shorter than one minute", Reject(FitFiles.Ride(FitFiles.Start, 30, _ => 200)));
    }

    [Fact]
    public void Files_exported_by_another_CoreGrind_instance_are_imported()
    {
        var ride = ActivityFitImport.Decode(FitFiles.Ride(FitFiles.Start, 120, _ => 200, product: "CoreGrind"));

        Assert.Equal(120, ride.ActiveSeconds);
        Assert.Equal("CoreGrind", ride.DeviceName);
    }

    private static string Reject(byte[] file) => Assert.Throws<FitImportException>(() => ActivityFitImport.Decode(file)).Message;
}

/// <summary>Synthetic FIT activity files written with the Garmin SDK.</summary>
internal static class FitFiles
{
    public static readonly DateTimeOffset Start = new(2026, 12, 6, 9, 0, 0, TimeSpan.Zero);

    public static byte[] Ride(DateTimeOffset start, int seconds, Func<int, ushort?> power, (int From, int To)? pause = null,
        Sport sport = Sport.Cycling, string? product = null, bool timers = true, byte? heartRate = 140,
        bool duplicateSeconds = false)
    {
        using var stream = new MemoryStream();
        var encoder = new Encode(ProtocolVersion.V20);
        encoder.Open(stream);
        var file = new FileIdMesg();
        file.SetType(Dynastream.Fit.File.Activity);
        file.SetManufacturer(Manufacturer.Development);
        file.SetProduct(2);
        file.SetTimeCreated(Time(start));
        encoder.Write(file);
        if (product is not null)
        {
            var device = new DeviceInfoMesg();
            device.SetDeviceIndex(0);
            device.SetTimestamp(Time(start));
            device.SetProductName(product);
            encoder.Write(device);
        }
        void Timer(int second, EventType type)
        {
            if (!timers) return;
            var timer = new EventMesg();
            timer.SetTimestamp(Time(start.AddSeconds(second)));
            timer.SetEvent(Event.Timer);
            timer.SetEventType(type);
            timer.SetEventGroup(0);
            encoder.Write(timer);
        }
        Timer(0, EventType.Start);
        for (var second = 0; second <= seconds; second++)
        {
            if (pause is { } skipped && second > skipped.From && second < skipped.To) continue;
            if (pause is { } resumed && second == resumed.To) Timer(second, EventType.Start);
            var record = new RecordMesg();
            record.SetTimestamp(Time(start.AddSeconds(second)));
            if (power(second) is { } watts) record.SetPower(watts);
            if (heartRate is { } bpm) record.SetHeartRate(bpm);
            record.SetCadence(90);
            encoder.Write(record);
            if (duplicateSeconds)
            {
                var extra = new RecordMesg();
                extra.SetTimestamp(Time(start.AddSeconds(second)));
                extra.SetSpeed(8.5f);
                encoder.Write(extra);
            }
            if (pause is { } paused && second == paused.From) Timer(second, EventType.Stop);
        }
        Timer(seconds, EventType.StopAll);
        var session = new SessionMesg();
        session.SetTimestamp(Time(start.AddSeconds(seconds)));
        session.SetStartTime(Time(start));
        session.SetSport(sport);
        session.SetEvent(Event.Session);
        session.SetEventType(EventType.Stop);
        encoder.Write(session);
        encoder.Close();
        return stream.ToArray();
    }

    private static Dynastream.Fit.DateTime Time(DateTimeOffset at) => new(at.UtcDateTime);
}
