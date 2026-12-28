using System.Text.Json;
using CoreGrind.Core.Activities;
using Dynastream.Fit;

namespace CoreGrind.Api.Activities;

internal sealed class FitImportException(string message) : Exception(message);

/// <summary>A decoded FIT ride before it is attached to a rider.</summary>
internal sealed record ImportedRide(DateTimeOffset StartedAtUtc, DateTimeOffset EndedAtUtc, double ActiveSeconds,
    ActivityEvent[] Events, ActivitySample[] Samples, string[] Metrics, string? DeviceName);

/// <summary>
/// Reads a FIT activity file into CoreGrind's recording model (ADR 0042, Nice to have: FIT import).
/// Timer start/stop events define active time; each active segment has its own continuity ID.
/// Missing or out-of-range readings are stored as unavailable, never as zero.
/// </summary>
internal static class ActivityFitImport
{
    public const int MaximumBytes = 32 * 1024 * 1024;
    public const string SourceId = "fit-import";
    public const string DefaultName = "Imported ride";
    private const int MaximumSamples = 1_000_000;
    private const int MaximumSegments = 49_999;
    private const double MinimumActiveSeconds = 60;
    private const double MaximumActiveSeconds = 4_294_967;

    private sealed record Point(DateTimeOffset At, double? Power, double? HeartRate, double? Cadence, double? Speed)
    {
        public bool HasMeasurement => Power is not null || HeartRate is not null || Cadence is not null || Speed is not null;
        public Point Merge(Point later) => this with
        {
            Power = Power ?? later.Power, HeartRate = HeartRate ?? later.HeartRate,
            Cadence = Cadence ?? later.Cadence, Speed = Speed ?? later.Speed,
        };
    }

    public static ImportedRide Decode(byte[] bytes)
    {
        var records = new List<RecordMesg>();
        var timers = new List<(DateTimeOffset At, bool Running)>();
        var sports = new List<Sport?>();
        var devices = new List<DeviceInfoMesg>();
        FileIdMesg? fileId = null;
        var tooManySamples = false;
        using (var stream = new MemoryStream(bytes, writable: false))
        {
            var decoder = new Decode();
            try
            {
                if (!decoder.IsFIT(stream)) throw new FitImportException("The file is not a FIT file.");
                stream.Position = 0;
                if (!decoder.CheckIntegrity(stream))
                    throw new FitImportException("The FIT file is damaged or incomplete. Export it again from your device or app.");
                stream.Position = 0;
                decoder.MesgEvent += (_, args) =>
                {
                    var mesg = args.mesg;
                    switch (mesg.Num)
                    {
                        case MesgNum.FileId:
                            fileId ??= new FileIdMesg(mesg);
                            break;
                        case MesgNum.Record:
                            if (records.Count < MaximumSamples) records.Add(new RecordMesg(mesg));
                            else tooManySamples = true;
                            break;
                        case MesgNum.Event:
                            var timer = new EventMesg(mesg);
                            if (timer.GetEvent() == Event.Timer && timer.GetTimestamp() is { } at &&
                                Running(timer.GetEventType()) is { } running)
                                timers.Add((Utc(at), running));
                            break;
                        case MesgNum.Session:
                            sports.Add(new SessionMesg(mesg).GetSport());
                            break;
                        case MesgNum.DeviceInfo:
                            devices.Add(new DeviceInfoMesg(mesg));
                            break;
                    }
                };
                if (!decoder.Read(stream)) throw new FitImportException(Unreadable);
            }
            catch (FitImportException) { throw; }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                throw new FitImportException(Unreadable);
            }
        }

        if (fileId?.GetType() is { } type && type != Dynastream.Fit.File.Activity)
            throw new FitImportException("Only FIT activity files can be imported.");
        if (sports.Any(sport => sport is not null && sport != Sport.Cycling && sport != Sport.Generic))
            throw new FitImportException("Only cycling activities can be imported.");
        if (tooManySamples) throw new FitImportException("The FIT file has more recorded samples than CoreGrind supports.");

        var points = Points(records);
        if (points.Count == 0) throw new FitImportException("The FIT file contains no recorded data.");
        if (points[0].At.Year < 2000)
            throw new FitImportException("The FIT file has no valid date. Check the clock on the recording device.");
        var segments = Segments(timers, points[0].At, points[^1].At);
        if (segments.Count > MaximumSegments) throw new FitImportException("The FIT file has more pauses than CoreGrind supports.");

        var samples = new List<ActivitySample>();
        var events = new List<ActivityEvent>();
        double before = 0;
        var index = 0;
        for (var i = 0; i < segments.Count; i++)
        {
            var (start, end) = segments[i];
            if (i == 0) events.Add(new("start", 0, start));
            else
            {
                events.Add(new("pause", before, segments[i - 1].End));
                events.Add(new("resume", before, start));
            }
            var continuity = $"fit-{i + 1}";
            while (index < points.Count && points[index].At < start) index++;
            for (; index < points.Count && points[index].At <= end; index++)
            {
                var point = points[index];
                if (!point.HasMeasurement) continue;
                samples.Add(new ActivitySample
                {
                    SourceId = SourceId,
                    ObservedAtUtc = point.At,
                    ActiveSeconds = before + (point.At - start).TotalSeconds,
                    ContinuityId = continuity,
                    PowerWatts = point.Power,
                    HeartRateBpm = point.HeartRate,
                    CadenceRpm = point.Cadence,
                    SpeedMetersPerSecond = point.Speed,
                });
            }
            before += (end - start).TotalSeconds;
        }
        if (before < MinimumActiveSeconds) throw new FitImportException("The ride is shorter than one minute of active time.");
        if (before > MaximumActiveSeconds) throw new FitImportException("The ride is longer than CoreGrind supports.");
        events.Add(new("complete", before, segments[^1].End));

        var metrics = new List<string>();
        if (samples.Any(sample => sample.PowerWatts is not null)) metrics.Add("powerWatts");
        if (samples.Any(sample => sample.HeartRateBpm is not null)) metrics.Add("heartRateBpm");
        if (samples.Any(sample => sample.CadenceRpm is not null)) metrics.Add("cadenceRpm");
        if (samples.Any(sample => sample.SpeedMetersPerSecond is not null)) metrics.Add("speedMetersPerSecond");

        var deviceName = devices
            .Where(device => device.GetDeviceIndex() is null or 0)
            .Select(device => device.GetProductNameAsString())
            .FirstOrDefault(name => !string.IsNullOrWhiteSpace(name))?
            .Replace("\0", "").Trim();
        if (deviceName is { Length: > 160 }) deviceName = deviceName[..160];
        if (string.IsNullOrEmpty(deviceName)) deviceName = null;

        return new(segments[0].Start, segments[^1].End, before, events.ToArray(), samples.ToArray(), metrics.ToArray(), deviceName);
    }

    public static ActivityRecording ToRecording(ImportedRide ride, string owner, Guid id, string fileSha256,
        double? ftpWatts, double? weightKg, string? timeZone)
    {
        var telemetry = ride.Samples.Length == 0
            ? null
            : new ActivityTelemetry(1, [new ActivitySource(SourceId, ride.DeviceName ?? "FIT file", "physical", ride.Metrics)],
                [], ride.Samples);
        return new ActivityRecording
        {
            OwnerId = owner,
            Id = id,
            Name = DefaultName,
            Notes = "",
            Rpe = null,
            Preferences = JsonSerializer.SerializeToElement(new { }),
            Mode = telemetry is null ? null : "sensors",
            Import = new ActivityImport("fit", fileSha256, ride.DeviceName),
            Telemetry = telemetry,
            Snapshot = new ActivitySnapshot
            {
                SchemaVersion = 1,
                Id = id,
                OwnerId = owner,
                WorkoutId = null,
                WorkoutRevision = null,
                TimeZone = timeZone is not null && TimeZoneInfo.TryFindSystemTimeZoneById(timeZone, out _) ? timeZone : null,
                Workout = null,
                FtpWatts = ftpWatts is > 0 ? ftpWatts : null,
                WeightKg = weightKg is > 0 ? weightKg : null,
                Status = "completed",
                PauseReason = null,
                ActiveSeconds = ride.ActiveSeconds,
                IntensityPercent = 100,
                InitialIntensityPercent = 100,
                PreparedAtUtc = ride.StartedAtUtc,
                StartedAtUtc = ride.StartedAtUtc,
                EndedAtUtc = ride.EndedAtUtc,
                UpdatedAtUtc = ride.EndedAtUtc,
                Events = ride.Events,
                DeliveredPromptKeys = [],
                TelemetrySamples = [],
                ControlMode = "manual",
                SyncState = "pending",
            },
        };
    }

    private const string Unreadable = "The FIT file could not be read.";

    private static DateTimeOffset Utc(Dynastream.Fit.DateTime value) =>
        new(System.DateTime.SpecifyKind(value.GetDateTime(), DateTimeKind.Utc));

    private static bool? Running(EventType? type) => type switch
    {
        EventType.Start => true,
        EventType.Stop or EventType.StopAll or EventType.StopDisable or EventType.StopDisableAll => false,
        _ => null,
    };

    private static List<Point> Points(List<RecordMesg> records)
    {
        var ordered = records
            .Where(record => record.GetTimestamp() is not null)
            .Select(record => new Point(Utc(record.GetTimestamp()), Power(record), HeartRate(record), Cadence(record), Speed(record)))
            .OrderBy(point => point.At)
            .ToList();
        // Some devices write several records for one second; split timestamps would break power continuity.
        var merged = new List<Point>(ordered.Count);
        foreach (var point in ordered)
        {
            if (merged.Count > 0 && merged[^1].At == point.At) merged[^1] = merged[^1].Merge(point);
            else merged.Add(point);
        }
        return merged;
    }

    private static List<(DateTimeOffset Start, DateTimeOffset End)> Segments(
        List<(DateTimeOffset At, bool Running)> timers, DateTimeOffset firstRecord, DateTimeOffset lastRecord)
    {
        var segments = new List<(DateTimeOffset Start, DateTimeOffset End)>();
        DateTimeOffset? open = null;
        // OrderBy is stable: a stop and start at the same instant keep their file order.
        foreach (var (at, running) in timers.OrderBy(timer => timer.At))
        {
            if (running) open ??= at;
            else if (open is { } start)
            {
                Add(start, at);
                open = null;
            }
        }
        if (open is { } unfinished) Add(unfinished, lastRecord > unfinished ? lastRecord : unfinished);
        if (segments.Count == 0 && lastRecord > firstRecord) segments.Add((firstRecord, lastRecord));
        if (segments.Count == 0) throw new FitImportException("The FIT file contains no active riding time.");
        return segments;

        void Add(DateTimeOffset start, DateTimeOffset end)
        {
            if (end <= start) return;
            if (segments.Count > 0 && start <= segments[^1].End)
            {
                // Touching or overlapping segments are one stretch of riding.
                if (end > segments[^1].End) segments[^1] = (segments[^1].Start, end);
                return;
            }
            segments.Add((start, end));
        }
    }

    private static double? Power(RecordMesg record) =>
        record.GetPower() is ushort watts && watts <= 5000 ? watts : null;

    private static double? HeartRate(RecordMesg record) =>
        record.GetHeartRate() is byte bpm && bpm is > 0 and < 255 ? bpm : null;

    private static double? Cadence(RecordMesg record)
    {
        if (record.GetCadence() is not byte rpm || rpm == byte.MaxValue) return null;
        var fraction = record.GetFractionalCadence() is float value && value is >= 0 and < 1 ? value : 0;
        return rpm + fraction;
    }

    private static double? Speed(RecordMesg record)
    {
        foreach (var candidate in new[] { record.GetEnhancedSpeed(), record.GetSpeed() })
            if (candidate is float speed && float.IsFinite(speed) && speed is >= 0 and <= 30) return speed;
        return null;
    }
}
