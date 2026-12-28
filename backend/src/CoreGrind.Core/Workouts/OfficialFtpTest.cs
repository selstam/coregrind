namespace CoreGrind.Core.Workouts;

public static class OfficialFtpTest
{
    public static bool Matches(WorkoutDocument template, WorkoutDocument workout) =>
        template.CoreGrindFtpTest is { } test && workout.DocumentType == "workout" &&
        (test.ProtocolId == "ftp-ramp" || (template.DisableIntensityChange == true) == (workout.DisableIntensityChange == true)) &&
        template.Sequence is { } original && workout.Sequence is { } candidate &&
        workout.BlockDefinitions is { Length: 0 } &&
        original.Select(ProtocolStep).SequenceEqual(candidate.Select(ProtocolStep));

    private static WorkoutStep ProtocolStep(WorkoutStep step) => step with
    {
        Name = null, NameMode = null, Description = null, Prompts = null
    };
}
