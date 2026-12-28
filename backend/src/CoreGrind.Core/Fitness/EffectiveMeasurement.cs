namespace CoreGrind.Core.Fitness;

public sealed record FtpChange(DateTimeOffset EffectiveAtUtc, double? FtpWatts, double? PreviousFtpWatts);
public sealed record WeightChange(DateTimeOffset EffectiveAtUtc, double? WeightKg);

/// <summary>Profile values in effect at a past instant, from the rider's measurement history.</summary>
public static class EffectiveMeasurement
{
    /// <summary>
    /// The FTP in effect at <paramref name="at"/>. Without any recorded FTP change the current profile value applies.
    /// Before the first recorded change, that change's previous value applies; if it has none, FTP is unavailable.
    /// </summary>
    public static double? FtpAt(IEnumerable<FtpChange> changes, DateTimeOffset at, double? current)
    {
        var known = changes.Where(c => c.FtpWatts is > 0).OrderBy(c => c.EffectiveAtUtc).ToArray();
        if (known.Length == 0) return current is > 0 ? current : null;
        var before = known.LastOrDefault(c => c.EffectiveAtUtc <= at);
        if (before is not null) return before.FtpWatts;
        return known[0].PreviousFtpWatts is > 0 ? known[0].PreviousFtpWatts : null;
    }

    /// <summary>The weight in effect at <paramref name="at"/>, or the current value when nothing earlier is recorded.</summary>
    public static double? WeightAt(IEnumerable<WeightChange> changes, DateTimeOffset at, double? current)
    {
        var before = changes.Where(c => c.WeightKg is > 0 && c.EffectiveAtUtc <= at)
            .OrderBy(c => c.EffectiveAtUtc).LastOrDefault();
        return before?.WeightKg ?? (current is > 0 ? current : null);
    }
}
