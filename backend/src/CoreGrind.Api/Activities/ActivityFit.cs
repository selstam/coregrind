using CoreGrind.Core.Activities;
using CoreGrind.Core.Workouts;
using Dynastream.Fit;
using FitTime = Dynastream.Fit.DateTime;

namespace CoreGrind.Api.Activities;

/// <summary>Activity interchange only; the original lossless recording stays in PostgreSQL.</summary>
public static class ActivityFit
{
    private const string SpeedFieldName = "coregrind_speed_meters_per_second";
    private const string DistanceCoverageFieldName = "coregrind_distance_coverage_seconds";
    private static readonly byte[] SpeedFieldSignature = System.Text.Encoding.ASCII.GetBytes(SpeedFieldName + "\0");
    private static readonly byte[] DistanceCoverageSignature = System.Text.Encoding.ASCII.GetBytes(DistanceCoverageFieldName + "\0");
    private static FitTime Time(DateTimeOffset utc) => new(utc.UtcDateTime);
    private static ushort Watts(double value) => (ushort)Math.Round(value, MidpointRounding.AwayFromZero);
    private static byte Rate(double value) => (byte)Math.Clamp(Math.Round(value, MidpointRounding.AwayFromZero), 0, 254);

    // Both signatures are FIT field-description strings from our own encoder.
    // Old speed exports predate the distance stream and its coverage field.
    public static bool NeedsDistanceStream(byte[] fitFile) =>
        fitFile.AsSpan().IndexOf(SpeedFieldSignature) >= 0 &&
        fitFile.AsSpan().IndexOf(DistanceCoverageSignature) < 0;

    public static byte[] Generate(ActivityRecording recording)
    {
        var s = recording.Snapshot;
        var start = s.StartedAtUtc!.Value;
        var end = s.EndedAtUtc!.Value;
        var samples = recording.Telemetry?.Samples ?? [];
        var distanceIntervals = DistanceIntervals(samples);
        var virtualData = recording.Telemetry?.Sources.Any(source => source.Kind == "virtual") == true;
        using var stream = new MemoryStream();
        var encoder = new Encode(ProtocolVersion.V20);
        encoder.Open(stream);
        var file = new FileIdMesg();
        file.SetType(Dynastream.Fit.File.Activity);
        file.SetManufacturer(Manufacturer.Development);
        file.SetProduct(1);
        file.SetTimeCreated(Time(start));
        encoder.Write(file);
        var software = new DeviceInfoMesg();
        software.SetDeviceIndex(0);
        software.SetTimestamp(Time(start));
        software.SetManufacturer(Manufacturer.Development);
        software.SetProductName("CoreGrind");
        software.SetSourceType(SourceType.Local);
        encoder.Write(software);

        // Developer provenance persists per record and session without pretending
        // the application has a registered manufacturer/device identifier.
        var developer = new DeveloperDataIdMesg();
        var appId = new Guid("7de97686-df9b-4b6f-819c-2721bcdf9c0e").ToByteArray();
        for (var i = 0; i < appId.Length; i++) developer.SetApplicationId(i, appId[i]);
        developer.SetDeveloperDataIndex(0);
        encoder.Write(developer);
        FieldDescriptionMesg Description(byte number, byte type, string name, string? units = null)
        {
            var field = new FieldDescriptionMesg();
            field.SetDeveloperDataIndex(0); field.SetFieldDefinitionNumber(number);
            field.SetFitBaseTypeId(type); field.SetFieldName(0, name);
            if (units is not null) field.SetUnits(0, units);
            encoder.Write(field);
            return field;
        }
        var virtualField = Description(0, FitBaseType.Uint8, "coregrind_virtual_source");
        var activeField = Description(1, FitBaseType.Float64, "coregrind_active_seconds", "s");
        var sourceField = Description(2, FitBaseType.String, "coregrind_source_id");
        var continuityField = Description(3, FitBaseType.String, "coregrind_continuity_id");
        var titleField = Description(4, FitBaseType.String, "coregrind_activity_name");
        var notesField = Description(5, FitBaseType.String, "coregrind_activity_notes");
        var coverageField = Description(6, FitBaseType.Float64, "coregrind_power_coverage_seconds", "s");
        var rawPowerField = Description(7, FitBaseType.Float64, "coregrind_power_watts", "W");
        var rawHrField = Description(8, FitBaseType.Float64, "coregrind_heart_rate_bpm", "bpm");
        var rawCadenceField = Description(9, FitBaseType.Float64, "coregrind_cadence_rpm", "rpm");
        var rawSpeedField = samples.Any(sample => sample.SpeedMetersPerSecond is not null)
            ? Description(10, FitBaseType.Float64, SpeedFieldName, "m/s")
            : null;
        var distanceCoverageField = rawSpeedField is not null
            ? Description(11, FitBaseType.Float64, DistanceCoverageFieldName, "s")
            : null;
        void Field(Mesg message, FieldDescriptionMesg description, object value)
        {
            var field = new DeveloperField(description, developer);
            // Unlike generated message string setters, DeveloperField.SetValue
            // expects the wire representation: null-terminated UTF-8 bytes.
            field.SetValue(value is string text ? FitText(text) : value);
            message.SetDeveloperField(field);
        }
        var timeline = new List<(DateTimeOffset At, int Order, Mesg Message)>();
        void Timer(DateTimeOffset at, EventType type)
        {
            var message = new EventMesg(); message.SetTimestamp(Time(at));
            message.SetEvent(Event.Timer); message.SetEventType(type); message.SetEventGroup(0);
            timeline.Add((at, type == EventType.Start ? 0 : 3, message));
        }
        var segments = new List<(double From, double To, DateTimeOffset Start, DateTimeOffset End)>();
        ActivityEvent? running = null;
        foreach (var e in s.Events)
        {
            if (e.Type is "start" or "resume")
            {
                running = e; Timer(e.AtUtc, EventType.Start);
            }
            else if (e.Type is "pause" or "recover" or "complete" or "endEarly" && running is not null)
            {
                // A crash followed by recovery does not turn the closed-app gap into timer time.
                var stoppedAt = e.Type == "recover" ? running.AtUtc.AddSeconds(Math.Max(0, e.ActiveSeconds - running.ActiveSeconds)) : e.AtUtc;
                segments.Add((running.ActiveSeconds, e.ActiveSeconds, running.AtUtc, stoppedAt));
                Timer(stoppedAt, EventType.StopAll); running = null;
            }
        }
        Timer(end, EventType.StopAll);
        DateTimeOffset At(double seconds, bool last)
        {
            var candidates = segments.Where(segment => seconds >= segment.From && seconds <= segment.To).ToArray();
            if (candidates.Length == 0) return seconds == 0 ? start : end;
            var segment = last ? candidates.First() : candidates.Last();
            return seconds == segment.To ? segment.End : segment.Start.AddSeconds(seconds - segment.From);
        }
        var sources = recording.Telemetry?.Sources.ToDictionary(source => source.Id) ?? [];
        foreach (var sample in samples)
        {
            var message = new RecordMesg(); message.SetTimestamp(Time(sample.ObservedAtUtc));
            if (sample.PowerWatts is { } power) { message.SetPower(Watts(power)); Field(message, rawPowerField, power); }
            if (sample.HeartRateBpm is { } hr && hr < 255) message.SetHeartRate(Rate(hr));
            if (sample.HeartRateBpm is { } rawHr) Field(message, rawHrField, rawHr);
            if (sample.CadenceRpm is { } cadence)
            {
                Field(message, rawCadenceField, cadence);
                if (cadence < 255) {
                    message.SetCadence((byte)Math.Floor(cadence));
                    message.SetFractionalCadence((float)(cadence - Math.Floor(cadence)));
                }
            }
            if (sample.SpeedMetersPerSecond is { } speed && rawSpeedField is not null)
            {
                message.SetSpeed((float)speed);
                message.SetEnhancedSpeed((float)speed);
                Field(message, rawSpeedField, speed);
            }
            if (distanceIntervals.Count > 0 && sample.ActiveSeconds >= distanceIntervals[0].From)
                message.SetDistance((float)DistanceAt(distanceIntervals, sample.ActiveSeconds));
            Field(message, virtualField, (byte)(sources[sample.SourceId].Kind == "virtual" ? 1 : 0));
            Field(message, activeField, sample.ActiveSeconds);
            Field(message, sourceField, sample.SourceId);
            Field(message, continuityField, sample.ContinuityId);
            timeline.Add((sample.ObservedAtUtc, 1, message));
        }
        void RecordBoundary(DateTimeOffset at)
        {
            var marker = new RecordMesg();
            marker.SetTimestamp(Time(at));
            timeline.Add((at, 1, marker));
        }
        // FIT readers can derive the recording span from whole-second record timestamps.
        // A boundary marker carries no measurements.
        var completedWorkout = s.Workout is not null && s.Status == "completed";
        if (samples.Length == 0 || (completedWorkout &&
            samples.Min(sample => sample.ObservedAtUtc).ToUnixTimeSeconds() > start.ToUnixTimeSeconds()))
            RecordBoundary(start);
        if (completedWorkout && end.ToUnixTimeSeconds() > start.ToUnixTimeSeconds() &&
            (samples.Length == 0 || samples.Max(sample => sample.ObservedAtUtc).ToUnixTimeSeconds() < end.ToUnixTimeSeconds()))
            RecordBoundary(end);
        // After the Ramp FTP test's ramp the rider free-spins; the Baseline Test continues with its performed plan.
        var freeSpin = s.RampEnd is not null && !WorkoutCompiler.ContinuesAfterRamp(s.Workout?.CoreGrindFtpTest);
        var plannedEnd = freeSpin ? s.RampEnd!.ActiveSeconds : s.ActiveSeconds;
        var intervals = s.Workout is { } workout
            ? WorkoutCompiler.Performed(WorkoutCompiler.Compile(workout), workout.CoreGrindFtpTest, s.RampEnd?.ActiveSeconds)
                .Occurrences.Where(o => o.OffsetSeconds < plannedEnd).ToArray()
            : [];
        ushort index = 0;
        foreach (var occurrence in intervals)
            WriteLap(occurrence.OffsetSeconds, Math.Min(plannedEnd, occurrence.OffsetSeconds + occurrence.Interval.DurationSeconds!.Value));
        if (freeSpin && s.ActiveSeconds > plannedEnd) WriteLap(plannedEnd, s.ActiveSeconds);
        void WriteLap(double from, double to)
        {
            var lap = new LapMesg(); lap.SetMessageIndex(index++); lap.SetStartTime(Time(At(from, false)));
            lap.SetTimestamp(Time(At(to, true))); lap.SetEvent(Event.Lap); lap.SetEventType(EventType.Stop);
            lap.SetSport(Sport.Cycling); lap.SetSubSport(SubSport.IndoorCycling);
            lap.SetTotalTimerTime((float)(to - from));
            lap.SetTotalElapsedTime((float)Math.Max(0, (At(to, true) - At(from, false)).TotalSeconds));
            if (distanceIntervals.Count > 0)
                lap.SetTotalDistance((float)(DistanceAt(distanceIntervals, to) - DistanceAt(distanceIntervals, from)));
            lap.SetLapTrigger(LapTrigger.Time);
            timeline.Add((At(to, true), 2, lap));
        }
        if (index == 0)
        {
            var lap = new LapMesg(); lap.SetMessageIndex(0); lap.SetTimestamp(Time(end)); lap.SetStartTime(Time(start));
            lap.SetTotalElapsedTime((float)(end - start).TotalSeconds); lap.SetTotalTimerTime((float)s.ActiveSeconds);
            lap.SetSport(Sport.Cycling); lap.SetSubSport(SubSport.IndoorCycling);
            lap.SetEvent(Event.Lap); lap.SetEventType(EventType.Stop); index = 1;
            if (distanceIntervals.Count > 0) lap.SetTotalDistance((float)distanceIntervals[^1].EndDistance);
            timeline.Add((end, 2, lap));
        }
        foreach (var item in timeline.OrderBy(item => item.At).ThenBy(item => item.Order)) encoder.Write(item.Message);
        var session = new SessionMesg(); session.SetMessageIndex(0); session.SetTimestamp(Time(end)); session.SetStartTime(Time(start));
        session.SetSport(Sport.Cycling); session.SetSubSport(SubSport.IndoorCycling);
        session.SetEvent(Event.Session); session.SetEventType(EventType.Stop);
        session.SetTotalTimerTime((float)s.ActiveSeconds); session.SetTotalElapsedTime((float)(end - start).TotalSeconds);
        session.SetFirstLapIndex(0); session.SetNumLaps(index);
        var powerStats = ActivityMetrics.Statistics(samples, sample => sample.PowerWatts);
        var hrStats = ActivityMetrics.Statistics(samples, sample => sample.HeartRateBpm);
        var cadenceStats = ActivityMetrics.Statistics(samples, sample => sample.CadenceRpm);
        var speedStats = ActivityMetrics.Statistics(samples, sample => sample.SpeedMetersPerSecond);
        if (powerStats.Average is { } avgPower) session.SetAvgPower(Watts(avgPower));
        if (powerStats.Maximum is { } maxPower) session.SetMaxPower(Watts(maxPower));
        if (powerStats.Integral is { } work && work < uint.MaxValue) session.SetTotalWork((uint)Math.Round(work));
        if (hrStats.Average is { } avgHr && avgHr < 255) session.SetAvgHeartRate(Rate(avgHr));
        if (hrStats.Maximum is { } maxHr && maxHr < 255) session.SetMaxHeartRate(Rate(maxHr));
        if (cadenceStats.Average is { } avgCadence && avgCadence < 255) session.SetAvgCadence(Rate(avgCadence));
        if (cadenceStats.Maximum is { } maxCadence && maxCadence < 255) session.SetMaxCadence(Rate(maxCadence));
        if (speedStats.Average is { } avgSpeed)
        {
            session.SetAvgSpeed((float)avgSpeed);
            session.SetEnhancedAvgSpeed((float)avgSpeed);
        }
        if (speedStats.Maximum is { } maxSpeed)
        {
            session.SetMaxSpeed((float)maxSpeed);
            session.SetEnhancedMaxSpeed((float)maxSpeed);
        }
        // The saved total integrates every live reading, the samples only the stored ones (R1-2), so it is
        // the session total whenever it exists. Records and laps keep the distance the samples cover.
        if (recording.VirtualDistance is { } saved) session.SetTotalDistance((float)saved.DistanceMeters);
        else if (distanceIntervals.Count > 0) session.SetTotalDistance((float)distanceIntervals[^1].EndDistance);
        Field(session, virtualField, (byte)(virtualData ? 1 : 0));
        Field(session, titleField, recording.Name);
        // FIT developer fields have a 255-byte size limit; full notes stay in the activity JSON.
        Field(session, notesField, recording.Notes);
        Field(session, coverageField, powerStats.Covered);
        if (distanceCoverageField is not null)
            Field(session, distanceCoverageField, distanceIntervals.Sum(interval => interval.To - interval.From));
        encoder.Write(session);
        var activity = new ActivityMesg(); activity.SetTimestamp(Time(end)); activity.SetNumSessions(1);
        activity.SetTotalTimerTime((float)s.ActiveSeconds); activity.SetType(Activity.Manual);
        activity.SetEvent(Event.Activity); activity.SetEventType(EventType.Stop); encoder.Write(activity);
        encoder.Close();
        stream.Position = 0;
        if (!new Decode().CheckIntegrity(stream))
            throw new InvalidOperationException("The generated FIT file failed its integrity check. Keep the local recording and retry synchronization.");
        return stream.ToArray();
    }
    private sealed record DistanceInterval(double From, double To, double StartSpeed, double EndSpeed, double StartDistance)
    {
        public double EndDistance => StartDistance + (StartSpeed + EndSpeed) / 2 * (To - From);
    }

    private static List<DistanceInterval> DistanceIntervals(ActivitySample[] samples)
    {
        var intervals = new List<DistanceInterval>();
        ActivitySample? previous = null;
        double total = 0;
        foreach (var sample in samples)
        {
            if (sample.SpeedMetersPerSecond is null && previous?.SourceId != sample.SourceId) continue;
            if (previous?.SpeedMetersPerSecond is { } fromSpeed &&
                sample.SpeedMetersPerSecond is { } toSpeed && ActivityMetrics.CoveredSeconds(previous, sample) > 0)
            {
                var interval = new DistanceInterval(previous.ActiveSeconds, sample.ActiveSeconds, fromSpeed, toSpeed, total);
                intervals.Add(interval);
                total = interval.EndDistance;
            }
            previous = sample;
        }
        return intervals;
    }

    private static double DistanceAt(List<DistanceInterval> intervals, double seconds)
    {
        // Find the last covered interval starting at or before this point.
        // Past the end of that interval, retain the accumulated total.
        int low = 0, high = intervals.Count;
        while (low < high)
        {
            var middle = low + (high - low) / 2;
            if (intervals[middle].From <= seconds) low = middle + 1;
            else high = middle;
        }
        if (low == 0) return 0;
        var interval = intervals[low - 1];
        if (seconds >= interval.To) return interval.EndDistance;
        var elapsed = seconds - interval.From;
        var speed = interval.StartSpeed + (interval.EndSpeed - interval.StartSpeed) * elapsed / (interval.To - interval.From);
        return interval.StartDistance + (interval.StartSpeed + speed) / 2 * elapsed;
    }

    private static byte[] FitText(string text)
    {
        var bytes = System.Text.Encoding.UTF8.GetBytes(text);
        var length = Math.Min(250, bytes.Length);
        // Keep complete Unicode characters and reserve one byte for the
        // terminator, including for empty strings. FIT fields are <=255 bytes.
        if (length < bytes.Length)
            while ((bytes[length] & 0xC0) == 0x80) length--;
        var encoded = new byte[length + 1];
        bytes.AsSpan(0, length).CopyTo(encoded);
        return encoded;
    }
}
