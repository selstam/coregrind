namespace CoreGrind.Core.Workouts;

public sealed record CompiledOccurrence(string Key, string IntervalId, string? DefinitionId,
    string? InstanceId, int RepetitionIndex, bool IsRecovery, double OffsetSeconds, WorkoutStep Interval);
public sealed record CompiledWorkout(double DurationSeconds, IReadOnlyList<CompiledOccurrence> Occurrences);

public static class WorkoutCompiler
{
    public static CompiledWorkout Compile(WorkoutDocument document)
    {
        if (WorkoutRules.Validate(document).Any(i => i.Severity == "error"))
            throw new ArgumentException("Validate the document before compilation.");
        var definitions = document.BlockDefinitions!.ToDictionary(b => b.Id!, StringComparer.OrdinalIgnoreCase);
        var result = new List<CompiledOccurrence>(); double elapsed = 0;
        void Add(WorkoutStep interval, string? definition = null, string? instance = null, int repetition = 0, bool recovery = false)
        {
            var key = instance is null ? interval.Id! : $"{instance}/{repetition}/{(recovery ? "recovery" : "interval")}/{interval.Id}";
            result.Add(new(key, interval.Id!, definition, instance, repetition, recovery, elapsed, interval));
            elapsed += interval.DurationSeconds!.Value;
        }
        foreach (var step in document.Sequence!)
        {
            if (step.Type != "block") { Add(step); continue; }
            var definition = definitions[step.BlockRef!];
            for (var r = 0; r < step.RepeatCount; r++)
            {
                foreach (var interval in definition.Intervals!) Add(interval, definition.Id, step.Id, r);
                if (r + 1 < step.RepeatCount && step.RecoveryBetweenRepetitions is not null)
                    Add(step.RecoveryBetweenRepetitions, definition.Id, step.Id, r, true);
            }
        }
        return new(elapsed, result);
    }

    /// <summary>Tests whose ramp ends early and then continues with the rest of the workout (the Baseline Test).</summary>
    public static bool ContinuesAfterRamp(FtpTestProtocol? test) => test?.ProtocolId == "baseline";

    /// <summary>End of the last scored ramp step, for tests that end the ramp when the rider stops pedalling.</summary>
    public static double? RampFinishSeconds(CompiledWorkout plan, FtpTestProtocol? test)
    {
        if (test is not { EndRampOnPedalStop: true }) return null;
        var final = plan.Occurrences.LastOrDefault(o => test.ScoredIntervalIds.Contains(o.IntervalId));
        return final is null ? null : final.OffsetSeconds + final.Interval.DurationSeconds!.Value;
    }

    /// <summary>
    /// The plan as ridden when a continuing test's ramp ended early: the ramp step in progress is cut at the ramp
    /// end, later ramp steps are dropped and everything after the ramp moves earlier. Steps before the cut keep
    /// their offsets, so recorded active seconds keep matching. Matches performedPlan in workout-core.
    /// </summary>
    public static CompiledWorkout Performed(CompiledWorkout plan, FtpTestProtocol? test, double? rampEndSeconds)
    {
        if (!ContinuesAfterRamp(test) || RampFinishSeconds(plan, test) is not double finish ||
            rampEndSeconds is not double cut || cut >= finish)
            return plan;
        var skip = finish - cut;
        var occurrences = new List<CompiledOccurrence>();
        foreach (var o in plan.Occurrences)
        {
            var end = o.OffsetSeconds + o.Interval.DurationSeconds!.Value;
            if (o.OffsetSeconds >= finish) occurrences.Add(o with { OffsetSeconds = o.OffsetSeconds - skip });
            else if (end <= cut) occurrences.Add(o);
            else if (o.OffsetSeconds < cut)
            {
                var duration = cut - o.OffsetSeconds;
                var prompts = o.Interval.Prompts?.Where(p => p.Anchor != "end" && p.OffsetSeconds < duration).ToArray();
                occurrences.Add(o with
                {
                    Interval = o.Interval with { DurationSeconds = duration, Prompts = prompts is { Length: > 0 } ? prompts : null }
                });
            }
        }
        return new(plan.DurationSeconds - skip, occurrences);
    }
}
