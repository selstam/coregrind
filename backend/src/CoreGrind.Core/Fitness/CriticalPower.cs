namespace CoreGrind.Core.Fitness;

/// <summary>Two-parameter critical power model: sustainable power plus a finite energy reserve above it.</summary>
public sealed record CriticalPowerModel(double CriticalPowerWatts, double WPrimeJoules)
{
    public double PowerAt(double seconds) => CriticalPowerWatts + WPrimeJoules / seconds;
}

public static class CriticalPower
{
    public const double MinimumSeconds = FitnessParameters.CriticalPowerMinimumSeconds;
    public const double MaximumSeconds = FitnessParameters.CriticalPowerMaximumSeconds;

    /// <summary>
    /// Fits work = CP × time + W′ by least squares to the best efforts between 2 and 20 minutes.
    /// Needs at least two durations, the longest a set multiple of the shortest. Returns null when
    /// the efforts do not describe a plausible model.
    /// </summary>
    public static CriticalPowerModel? Fit(IEnumerable<(double Seconds, double Watts)> efforts)
    {
        var points = efforts
            .Where(p => p.Seconds is >= MinimumSeconds and <= MaximumSeconds && double.IsFinite(p.Watts) && p.Watts > 0)
            .GroupBy(p => p.Seconds)
            .Select(g => (Seconds: g.Key, Watts: g.Max(p => p.Watts)))
            .ToArray();
        if (points.Length < 2 || points.Max(p => p.Seconds) < FitnessParameters.CriticalPowerDurationRatio * points.Min(p => p.Seconds)) return null;

        double n = points.Length, sumT = 0, sumW = 0, sumTT = 0, sumTW = 0;
        foreach (var (seconds, watts) in points)
        {
            var work = seconds * watts;
            sumT += seconds;
            sumW += work;
            sumTT += seconds * seconds;
            sumTW += seconds * work;
        }
        var denominator = n * sumTT - sumT * sumT;
        if (denominator <= 0) return null;
        var criticalPower = (n * sumTW - sumT * sumW) / denominator;
        var wPrime = (sumW - criticalPower * sumT) / n;
        return double.IsFinite(criticalPower) && double.IsFinite(wPrime) && criticalPower > 0 && wPrime >= 0
            ? new(criticalPower, wPrime)
            : null;
    }
}
