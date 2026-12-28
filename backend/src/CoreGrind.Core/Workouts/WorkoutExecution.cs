namespace CoreGrind.Core.Workouts;

public sealed class WorkoutExecution(WorkoutDocument document)
{
    private readonly IReadOnlyList<CompiledOccurrence> intervals = WorkoutCompiler.Compile(document).Occurrences;
    private readonly WorkoutDocument definition = document;

    public bool Matches(WorkoutExecution other)
    {
        var test = definition.CoreGrindFtpTest;
        var otherTest = other.definition.CoreGrindFtpTest;
        if ((definition.SimulationMode == "on") != (other.definition.SimulationMode == "on") ||
            (definition.DisableIntensityChange == true) != (other.definition.DisableIntensityChange == true) ||
            definition.Tolerance != other.definition.Tolerance ||
            test?.ProtocolId != otherTest?.ProtocolId || test?.ProtocolVersion != otherTest?.ProtocolVersion ||
            (test?.EndRampOnPedalStop == true) != (otherTest?.EndRampOnPedalStop == true) ||
            (test?.HeartRateIntervalId is null) != (otherTest?.HeartRateIntervalId is null) ||
            intervals.Count != other.intervals.Count)
            return false;

        for (var index = 0; index < intervals.Count; index++)
        {
            var left = intervals[index];
            var right = other.intervals[index];
            var a = left.Interval;
            var b = right.Interval;
            if (a.Type != b.Type || a.DurationSeconds != b.DurationSeconds || a.Power != b.Power ||
                a.CadenceRpm != b.CadenceRpm || a.ErgMode != b.ErgMode || a.Tolerance != b.Tolerance ||
                a.HeartRateLimit != b.HeartRateLimit ||
                (test?.HeartRateIntervalId == left.IntervalId) != (otherTest?.HeartRateIntervalId == right.IntervalId) ||
                a.GradeProfile?.Interpolation != b.GradeProfile?.Interpolation ||
                !(a.GradeProfile?.Points ?? []).SequenceEqual(b.GradeProfile?.Points ?? []) ||
                (test?.ScoredIntervalIds.Contains(left.IntervalId) == true) !=
                (otherTest?.ScoredIntervalIds.Contains(right.IntervalId) == true))
                return false;
        }
        return true;
    }
}
