using CoreGrind.Core.Fitness;
using CoreGrind.Core.Workouts;

namespace CoreGrind.Core.Activities;

public sealed record FtpEffort(double StartSeconds, double EndSeconds, double AverageWatts, string SourceId,
    string? SourceKind = null);

/// <summary>A power-profile point from an assessment test: the best average power over <c>DurationSeconds</c>,
/// or the reason the effort does not count.</summary>
public sealed record FtpProfilePoint(int DurationSeconds, FtpEffort? Effort, string? Reason = null);

/// <summary>Heart-rate results of the Baseline Test. Values are null when unavailable; <c>Reason</c> says why.</summary>
public sealed record FtpHeartRate(double? PeakBpm, double? ThresholdBpm, double? AverageWatts, int? FtpWatts,
    double StartSeconds, double EndSeconds, string? Reason = null);

public sealed record FtpAssessment(string Method, FtpEffort? Effort, int? ProposedWatts,
    string State, string? Reason = null, string? TrainerMode = null,
    FtpProfilePoint[]? Profile = null, FtpHeartRate? HeartRate = null);

public static class FtpAssessmentRules
{
    public static bool Qualifies(int proposed, double current) =>
        current > 0 && proposed > current && (proposed - current >= 5 || (proposed - current) * 100 >= current * 3);

    public static FtpAssessment? Evaluate(ActivityRecording recording, WorkoutDocument? official, double? current)
    {
        var snapshot = recording.Snapshot;
        if (official?.CoreGrindFtpTest is not { } protocol)
        {
            if (snapshot.Status != "completed" || current is not > 0) return null;
            var ordinary = ContinuousPower(recording);
            foreach (var (seconds, factor, method, state) in new[]
            {
                (3600, 1.0, "hour", "offered"), (1200, 0.95, "twentyMinuteEffort", "confirm")
            })
            {
                if (Best(ordinary, seconds, 0, snapshot.ActiveSeconds) is not { } effort) continue;
                var result = Result(method, effort, factor, state);
                if (Qualifies(result.ProposedWatts!.Value, current.Value)) return result;
            }
            return null;
        }

        var plan = WorkoutCompiler.Compile(official);
        var phases = plan.Occurrences
            .Where(item => protocol.ScoredIntervalIds.Contains(item.IntervalId)).ToArray();
        var methodName = protocol.ProtocolId;
        FtpAssessment Invalid(string reason) => new(methodName, null, null, "invalid", reason);
        if (phases.Length == 0) return Invalid("The official test has no scored interval.");
        if (methodName == "power-profile") return PowerProfile(recording, phases);
        var start = phases[0].OffsetSeconds;
        var final = phases[^1];
        var plannedEnd = final.OffsetSeconds + final.Interval.DurationSeconds!.Value;
        var ramp = methodName is "ftp-ramp" or "baseline";
        var end = ramp ? snapshot.RampEnd?.ActiveSeconds ?? 0 : plannedEnd;
        if (end <= start || end > plannedEnd || end > snapshot.ActiveSeconds)
            return Invalid("The scored effort was not completed.");
        if (snapshot.Events.Any(e => e.Type is "pause" or "recover" &&
            e.ActiveSeconds >= start && e.ActiveSeconds < end))
            return Invalid("The scored effort was paused or interrupted.");
        if (ramp && snapshot.FtpControlFailed == true)
            return Invalid("Trainer control was interrupted during the ramp.");

        var power = ContinuousPower(recording);
        var span = power.FirstOrDefault(s => s.Start <= start && s.End >= end);
        if (span is null) return Invalid("The scored effort needs continuous measured power.");
        var modeEvents = snapshot.Events.Where(e => e.Type is "ergOn" or "ergOff").ToArray();
        var initiallyControlled = modeEvents.LastOrDefault(e => e.ActiveSeconds <= start)?.Type == "ergOn";
        var usedErg = initiallyControlled || modeEvents.Any(e => e.Type == "ergOn" && e.ActiveSeconds < end && e.ActiveSeconds >= start);
        var releasedDuringEffort = modeEvents.Any(e => e.Type == "ergOff" && e.ActiveSeconds > start && e.ActiveSeconds < end);
        var mode = usedErg ? releasedDuringEffort ? "mixed" : "erg" : "manual";

        if (!ramp)
            return Result(methodName, span.Effort(start, end - start), FitnessParameters.TwentyMinuteFtpFactor, "result") with
            {
                TrainerMode = mode
            };

        if (Best([span], 60, start, end) is not { } best)
            return Invalid("The ramp needs a full minute of continuous measured power.");
        var rampResult = Result(methodName, best, FitnessParameters.RampFtpFactor, "result") with { TrainerMode = mode };
        return methodName == "baseline"
            ? rampResult with { HeartRate = BaselineHeartRate(recording, plan, protocol, end) }
            : rampResult;
    }

    /// <summary>
    /// The Baseline Test's heart-rate part: the session's peak heart rate before the limited effort, and the average
    /// heart rate and power over the effort's final minutes (threshold heart rate and a second FTP estimate).
    /// </summary>
    private static FtpHeartRate? BaselineHeartRate(ActivityRecording recording, CompiledWorkout plan,
        FtpTestProtocol protocol, double rampEnd)
    {
        var snapshot = recording.Snapshot;
        var limited = WorkoutCompiler.Performed(plan, protocol, rampEnd).Occurrences
            .FirstOrDefault(o => o.IntervalId == protocol.HeartRateIntervalId);
        if (limited is null) return null;
        var effortEnd = limited.OffsetSeconds + limited.Interval.DurationSeconds!.Value;
        var from = Math.Max(limited.OffsetSeconds, effortEnd - FitnessParameters.HeartRateEffortScoredSeconds);
        var samples = HeartRateSamples(recording);
        var before = samples.Where(s => s.ActiveSeconds < limited.OffsetSeconds).Select(s => s.Bpm).DefaultIfEmpty().Max();
        double? peak = before > 0 ? before : null;
        FtpHeartRate Unavailable(string reason) => new(peak, null, null, null, from, effortEnd, reason);
        if (snapshot.ActiveSeconds < effortEnd - 0.001)
            return Unavailable("The heart-rate-limited effort was not completed.");
        if (snapshot.Events.Any(e => e.Type is "pause" or "recover" && e.ActiveSeconds >= limited.OffsetSeconds &&
            e.ActiveSeconds < effortEnd))
            return Unavailable("The heart-rate-limited effort was paused or interrupted.");
        var scored = samples.Where(s => s.ActiveSeconds >= from && s.ActiveSeconds <= effortEnd).ToArray();
        var coveredSeconds = scored.Select(s => Math.Floor(s.ActiveSeconds)).Distinct().Count();
        if (coveredSeconds < (effortEnd - from) * FitnessParameters.HeartRateCoverageShare)
            return Unavailable("The heart-rate-limited effort needs continuous heart rate.");
        var span = ContinuousPower(recording).FirstOrDefault(s => s.Start <= from && s.End >= effortEnd);
        if (span is null) return Unavailable("The heart-rate-limited effort needs continuous measured power.");
        var averageWatts = span.Effort(from, effortEnd - from).AverageWatts;
        return new(peak, scored.Average(s => s.Bpm), averageWatts,
            (int)Math.Round(averageWatts * FitnessParameters.HeartRateEffortFtpFactor, MidpointRounding.AwayFromZero),
            from, effortEnd);
    }

    /// <summary>Samples from the heart-rate source with the most readings.</summary>
    private static (double ActiveSeconds, double Bpm)[] HeartRateSamples(ActivityRecording recording)
    {
        if (recording.Telemetry is not { } telemetry) return [];
        return telemetry.Samples.Where(s => s.HeartRateBpm is > 0).GroupBy(s => s.SourceId)
            .OrderByDescending(group => group.Count()).FirstOrDefault()?
            .Select(s => (s.ActiveSeconds, s.HeartRateBpm!.Value)).ToArray() ?? [];
    }

    /// <summary>
    /// Power Profile Test: each scored effort counts on its own when it was not interrupted, ERG stayed off and power
    /// was measured throughout. Sprints give the best 5 seconds; longer efforts their full duration. FTP comes from
    /// the 20-minute effort.
    /// </summary>
    private static FtpAssessment PowerProfile(ActivityRecording recording, CompiledOccurrence[] efforts)
    {
        var snapshot = recording.Snapshot;
        var power = ContinuousPower(recording);
        var modeEvents = snapshot.Events.Where(e => e.Type is "ergOn" or "ergOff").ToArray();
        var points = new Dictionary<int, FtpProfilePoint>();
        foreach (var effort in efforts)
        {
            var start = effort.OffsetSeconds;
            var duration = effort.Interval.DurationSeconds!.Value;
            var end = start + duration;
            var sprint = duration <= FitnessParameters.SprintMaximumSeconds;
            var seconds = sprint ? FitnessParameters.SprintSeconds : (int)Math.Round(duration);
            var released = start + Math.Min(FitnessParameters.TestErgReleaseSeconds, duration / 2);
            string? reason = null;
            FtpEffort? scored = null;
            if (snapshot.ActiveSeconds < end - 0.001)
                reason = "The effort was not completed.";
            else if (snapshot.Events.Any(e => e.Type is "pause" or "recover" && e.ActiveSeconds >= start && e.ActiveSeconds < end))
                reason = "The effort was paused or interrupted.";
            else if (modeEvents.LastOrDefault(e => e.ActiveSeconds <= released)?.Type == "ergOn" ||
                modeEvents.Any(e => e.Type == "ergOn" && e.ActiveSeconds > released && e.ActiveSeconds < end))
                reason = "ERG was on during the effort.";
            else if (power.FirstOrDefault(s => s.Start <= start && s.End >= end) is not { } span)
                reason = "The effort needs continuous measured power.";
            else
                scored = sprint ? Best([span], seconds, start, end) : span.Effort(start, duration);
            if (scored is null && reason is null) reason = "The effort needs continuous measured power.";
            // Keep the best counted effort for each duration, or the first reason when none counted.
            if (!points.TryGetValue(seconds, out var existing) ||
                (scored is not null && (existing.Effort is null || scored.AverageWatts > existing.Effort.AverageWatts)))
                points[seconds] = new FtpProfilePoint(seconds, scored, scored is null ? reason : null);
        }
        var profile = points.Values.OrderBy(p => p.DurationSeconds).ToArray();
        if (!profile.Any(p => p.Effort is not null))
            return new("power-profile", null, null, "invalid", profile.Select(p => p.Reason).FirstOrDefault(r => r is not null) ??
                "No effort counted.", Profile: profile);
        if (points.GetValueOrDefault(1200) is { Effort: { } twenty })
            return Result("power-profile", twenty, FitnessParameters.TwentyMinuteFtpFactor, "result") with
            {
                TrainerMode = "manual", Profile = profile
            };
        return new("power-profile", null, null, "result",
            "The 20-minute effort did not count, so there is no FTP estimate.", "manual", profile);
    }

    private static FtpAssessment Result(string method, FtpEffort effort, double factor, string state) =>
        new(method, effort, (int)Math.Round(effort.AverageWatts * factor, MidpointRounding.AwayFromZero), state);

    internal static List<PowerSpan> ContinuousPower(ActivityRecording record)
    {
        var spans = new List<PowerSpan>();
        if (record.Telemetry is not { } telemetry) return spans;
        var sources = telemetry.Sources.Where(s => s.Metrics.Contains("powerWatts")).ToDictionary(s => s.Id);
        var breaks = record.Snapshot.Events.Where(e => e.Type is "pause" or "recover")
            .Select(e => e.ActiveSeconds).Order().ToArray();
        var nextBreak = 0;
        PowerSpan? span = null;
        ActivitySample? previous = null;
        foreach (var sample in telemetry.Samples)
        {
            if (!sources.TryGetValue(sample.SourceId, out var source)) continue;
            if (sample.PowerWatts is null && previous?.SourceId != sample.SourceId) continue;
            var interrupted = false;
            while (nextBreak < breaks.Length && breaks[nextBreak] <= sample.ActiveSeconds)
            {
                interrupted |= previous is not null && breaks[nextBreak] >= previous.ActiveSeconds;
                nextBreak++;
            }
            if (sample.PowerWatts is null)
            {
                span = null;
                previous = null;
                continue;
            }
            if (previous is null || interrupted || ActivityMetrics.CoveredSeconds(previous, sample) <= 0)
            {
                span = new PowerSpan(source);
                spans.Add(span);
            }
            span!.Add(sample.ActiveSeconds, sample.PowerWatts.Value);
            previous = sample;
        }
        return spans;
    }

    internal static FtpEffort? Best(IEnumerable<PowerSpan> spans, double seconds, double from, double to)
    {
        FtpEffort? best = null;
        foreach (var span in spans)
        {
            var first = Math.Max(from, span.Start);
            var last = Math.Min(to, span.End) - seconds;
            if (last < first) continue;
            var cuts = span.Times.SelectMany(t => new[] { t, t - seconds })
                .Where(t => t > first && t < last).Append(first).Append(last).Distinct().Order();
            double? previous = null;
            foreach (var cut in cuts)
            {
                Consider(cut);
                if (previous is double left)
                {
                    // The integral's slope is endpoint power minus starting power.
                    // Between sample boundaries it varies linearly.
                    var a = span.At(left + seconds).Watts - span.At(left).Watts;
                    var b = span.At(cut + seconds).Watts - span.At(cut).Watts;
                    if (a > 0 && b < 0) Consider(left + (cut - left) * a / (a - b));
                }
                previous = cut;
            }
            void Consider(double start)
            {
                var effort = span.Effort(start, seconds);
                if (best is null || effort.AverageWatts > best.AverageWatts) best = effort;
            }
        }
        return best;
    }

    internal sealed class PowerSpan(ActivitySource source)
    {
        public List<double> Times { get; } = [];
        private readonly List<double> watts = [];
        private readonly List<double> joules = [];
        public double Start => Times[0];
        public double End => Times[^1];
        public string Kind => source.Kind;

        public void Add(double time, double value)
        {
            joules.Add(Times.Count == 0 ? 0 : joules[^1] + (time - End) * (value + watts[^1]) / 2);
            Times.Add(time);
            watts.Add(value);
        }

        public (double Watts, double Joules) At(double time)
        {
            time = Math.Clamp(time, Start, End);
            var index = Times.BinarySearch(time);
            if (index >= 0) return (watts[index], joules[index]);
            var end = ~index;
            var start = end - 1;
            var seconds = time - Times[start];
            var value = watts[start] + (watts[end] - watts[start]) * seconds / (Times[end] - Times[start]);
            return (value, joules[start] + seconds * (value + watts[start]) / 2);
        }

        public FtpEffort Effort(double start, double seconds) =>
            new(start, start + seconds, (At(start + seconds).Joules - At(start).Joules) / seconds, source.Id, source.Kind);
    }
}
