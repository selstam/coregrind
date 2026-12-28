namespace CoreGrind.Core.Activities;

/// <summary>Where a saved activity came from.</summary>
public static class ActivityOrigins
{
    /// <summary>Recorded by CoreGrind and synchronized from the browser.</summary>
    public const string Recorded = "recorded";

    /// <summary>Imported from a FIT activity file recorded by another device or application.</summary>
    public const string FitImport = "fitImport";
}

public static class ActivityOverlap
{
    /// <summary>
    /// True when two rides overlap by at least <see cref="Fitness.FitnessParameters.DuplicateRideOverlapShare"/>
    /// of the shorter one's wall-clock duration.
    /// Such rides are most likely the same ride recorded twice.
    /// </summary>
    public static bool IsSignificant(DateTimeOffset firstStart, DateTimeOffset firstEnd,
        DateTimeOffset secondStart, DateTimeOffset secondEnd)
    {
        var overlap = (firstEnd < secondEnd ? firstEnd : secondEnd) - (firstStart > secondStart ? firstStart : secondStart);
        if (overlap <= TimeSpan.Zero) return false;
        var shorter = Math.Min((firstEnd - firstStart).Ticks, (secondEnd - secondStart).Ticks);
        return overlap.Ticks >= shorter * Fitness.FitnessParameters.DuplicateRideOverlapShare;
    }
}
