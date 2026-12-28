using CoreGrind.Core.Activities;

namespace CoreGrind.Core.Fitness;

/// <summary>A ride's contribution to the power profile: its stored power curve and FTP assessment.</summary>
public sealed record ProfileRide(Guid ActivityId, DateOnly Date, DateTimeOffset StartedAtUtc, PowerCurvePoint[] Curve,
    FtpAssessment? Assessment);

/// <summary>A power-profile value. <c>Source</c> is <c>test</c> for a Power Profile Test effort, otherwise <c>ride</c>.</summary>
public sealed record ProfilePoint(int DurationSeconds, double AverageWatts, Guid ActivityId, DateOnly Date, string Source);

/// <summary>The profile and the Power Profile Test it starts from, if any.</summary>
public sealed record PowerProfileResult(ProfilePoint[] Points, ProfileRide? Test);

/// <summary>
/// The rider's power profile (ADR 0042, ADR 0043). Values from a dedicated test are treated as maximal; values from
/// other rides are lower bounds and only raise the profile. So the newest complete Power Profile Test resets the
/// whole profile: from then on only that ride and later rides count. Without one, the best value of every ride counts.
/// </summary>
public static class PowerProfile
{
    /// <summary>A Power Profile Test whose every effort counted with physical (not simulated) power.</summary>
    public static bool IsCompleteTest(FtpAssessment? assessment) =>
        assessment is { Method: "power-profile", Profile: { Length: > 0 } points } &&
        points.All(point => point.Effort is { SourceKind: not "virtual" });

    public static PowerProfileResult Build(IEnumerable<ProfileRide> rides)
    {
        var all = rides.ToArray();
        var test = all.Where(ride => IsCompleteTest(ride.Assessment)).MaxBy(ride => ride.StartedAtUtc);
        var counted = test is null ? all : all.Where(ride => ride.StartedAtUtc >= test.StartedAtUtc);
        var best = new Dictionary<int, ProfilePoint>();
        foreach (var ride in counted.OrderBy(ride => ride.StartedAtUtc))
            foreach (var point in ride.Curve)
                if (!best.TryGetValue(point.DurationSeconds, out var current) || point.AverageWatts > current.AverageWatts)
                    best[point.DurationSeconds] = new(point.DurationSeconds, point.AverageWatts, ride.ActivityId, ride.Date, "ride");

        if (test is not null)
            foreach (var tested in test.Assessment!.Profile!)
            {
                var effort = tested.Effort!;
                // A tested value stands until a later ride beats it.
                if (best.TryGetValue(tested.DurationSeconds, out var current) && current.ActivityId != test.ActivityId &&
                    current.AverageWatts > effort.AverageWatts)
                    continue;
                // The test ride's own curve can hold a slightly higher window than the scored effort.
                var watts = current is { } own && own.ActivityId == test.ActivityId
                    ? Math.Max(own.AverageWatts, effort.AverageWatts) : effort.AverageWatts;
                best[tested.DurationSeconds] = new(tested.DurationSeconds, watts, test.ActivityId, test.Date, "test");
            }
        return new(best.Values.OrderBy(point => point.DurationSeconds).ToArray(), test);
    }
}
