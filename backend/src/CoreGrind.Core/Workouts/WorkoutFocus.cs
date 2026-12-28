namespace CoreGrind.Core.Workouts;

public static class WorkoutFocus
{
    public static bool IsSupported(string? value) => value is
        "endurance" or "tempo" or "sweetSpot" or "threshold" or "vo2max" or
        "anaerobic" or "sprint" or "mixed" or "recovery" or "assessment";
}
