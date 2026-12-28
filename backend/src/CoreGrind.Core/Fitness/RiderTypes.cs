namespace CoreGrind.Core.Fitness;

/// <summary>One duration of the rider profile. <c>Score</c> is relative to the rider's own average (100).</summary>
public sealed record RiderTypeSpoke(int DurationSeconds, string Type, string Group, double? Watts, double? Score);

/// <summary>
/// A value shown on the profile for orientation but never used to determine the type: <c>cp</c> or <c>ftp</c>.
/// <c>Source</c> says where an FTP came from (<c>profile</c> or <c>estimated</c>). Scored like a 1-hour power.
/// </summary>
public sealed record RiderTypeReference(string Kind, double Watts, string? Source, double? Score);

/// <summary>
/// The rider profile. <c>Type</c> is the strongest duration when it stands out; otherwise <c>Balanced</c> is true.
/// <c>Approximate</c> means the balanced curve used a default FTP level because weight or FTP is missing.
/// <c>Reason</c> is <c>notEnoughData</c> when too few durations have a value.
/// </summary>
public sealed record RiderTypeResult(RiderTypeSpoke[] Spokes, RiderTypeSpoke? Type, bool Balanced,
    RiderTypeSpoke? Strength, RiderTypeSpoke? Development, bool Approximate, string? Reason,
    RiderTypeReference[] References);

/// <summary>
/// Rider types from the rider's own power profile (ADR 0044). Each type belongs to a duration. The rider's best power
/// at each duration is divided by a balanced curve's power there, then by the rider's own average over all
/// durations, so 100 is the rider's average and the type is where the rider is relatively strongest. It never
/// compares the rider with other riders: a 100 W FTP with a 1,000 W sprint is a sprinter.
/// </summary>
public static class RiderTypes
{
    public static IReadOnlyList<(int Seconds, string Type, string Group)> Spokes { get; } = Array.AsReadOnly(new[]
    {
        (10, "powerSprinter", "sprinter"),
        (120, "roadSprinter", "sprinter"),
        (180, "pursuiter", "attacker"),
        (240, "puncheur", "attacker"),
        (300, "breakawaySpecialist", "attacker"),
        (360, "rouleur", "allRounder"),
        (480, "gcSpecialist", "allRounder"),
        (600, "climber", "allRounder"),
        (1200, "sprintTimeTrialist", "endurance"),
        (3600, "timeTrialist", "endurance"),
        (7200, "centuryRider", "endurance"),
        (10800, "triathlete", "endurance"),
    });

    /// <summary>A balanced rider's power at <paramref name="seconds"/> as a multiple of FTP, at an FTP level in W/kg.
    /// Interpolated on logarithmic scales between 5 s, 1 min, 5 min and the long durations.</summary>
    public static double BalancedRatio(double seconds, double ftpWattsPerKg)
    {
        var levels = FitnessParameters.BalancedCurveByLevel;
        var level = Math.Clamp(ftpWattsPerKg, levels[0].FtpWattsPerKg, levels[^1].FtpWattsPerKg);
        var (five, minute, fiveMinutes) = (levels[0].FiveSeconds, levels[0].OneMinute, levels[0].FiveMinutes);
        for (var index = 1; index < levels.Count; index++)
        {
            var (low, high) = (levels[index - 1], levels[index]);
            if (level > high.FtpWattsPerKg) continue;
            var share = (level - low.FtpWattsPerKg) / (high.FtpWattsPerKg - low.FtpWattsPerKg);
            five = low.FiveSeconds + (high.FiveSeconds - low.FiveSeconds) * share;
            minute = low.OneMinute + (high.OneMinute - low.OneMinute) * share;
            fiveMinutes = low.FiveMinutes + (high.FiveMinutes - low.FiveMinutes) * share;
            break;
        }
        var anchors = new List<(double Seconds, double Ratio)> { (5, five), (60, minute), (300, fiveMinutes) };
        anchors.AddRange(FitnessParameters.BalancedLongDurations.Select(point => ((double)point.Seconds, point.RatioToFtp)));
        if (seconds <= anchors[0].Seconds) return anchors[0].Ratio;
        for (var index = 1; index < anchors.Count; index++)
        {
            var (from, to) = (anchors[index - 1], anchors[index]);
            if (seconds > to.Seconds) continue;
            var share = (Math.Log(seconds) - Math.Log(from.Seconds)) / (Math.Log(to.Seconds) - Math.Log(from.Seconds));
            return Math.Exp(Math.Log(from.Ratio) + (Math.Log(to.Ratio) - Math.Log(from.Ratio)) * share);
        }
        return anchors[^1].Ratio;
    }

    /// <param name="references">CP and FTP to place on the profile; they never change the type.</param>
    public static RiderTypeResult Determine(IEnumerable<ProfilePoint> profile, double? ftpWatts, double? weightKg,
        IEnumerable<(string Kind, double Watts, string? Source)>? references = null)
    {
        var approximate = ftpWatts is not > 0 || weightKg is not > 0;
        var level = approximate ? FitnessParameters.DefaultFtpWattsPerKg : ftpWatts!.Value / weightKg!.Value;
        var watts = profile.Where(point => point.AverageWatts > 0)
            .ToDictionary(point => point.DurationSeconds, point => point.AverageWatts);
        var relative = Spokes.ToDictionary(spoke => spoke.Seconds,
            spoke => watts.TryGetValue(spoke.Seconds, out var value) ? value / BalancedRatio(spoke.Seconds, level) : (double?)null);
        var known = relative.Values.OfType<double>().ToArray();
        var enough = known.Length >= FitnessParameters.RiderTypeMinimumDurations &&
            relative[Spokes[0].Seconds] is not null && relative[1200] is not null;
        // Dividing by the geometric mean makes 100 the rider's own average, whatever the absolute level.
        var average = known.Length == 0 ? 0 : Math.Exp(known.Average(value => Math.Log(value)));
        var spokes = Spokes.Select(spoke => new RiderTypeSpoke(spoke.Seconds, spoke.Type, spoke.Group,
                watts.TryGetValue(spoke.Seconds, out var value) ? value : null,
                enough && relative[spoke.Seconds] is double score ? 100 * score / average : null))
            .ToArray();
        // CP and FTP are threshold-like powers, so they are scaled like the balanced curve's 1-hour power.
        var placed = (references ?? []).Where(reference => reference.Watts > 0)
            .Select(reference => new RiderTypeReference(reference.Kind, reference.Watts, reference.Source,
                enough ? 100 * reference.Watts / BalancedRatio(3600, level) / average : null))
            .ToArray();
        if (!enough) return new(spokes, null, false, null, null, approximate, "notEnoughData", placed);

        var scored = spokes.Where(spoke => spoke.Score is not null).ToArray();
        var strongest = scored.MaxBy(spoke => spoke.Score!.Value)!;
        var development = scored.Where(spoke => spoke.DurationSeconds <= FitnessParameters.RiderTypeDevelopmentMaximumSeconds)
            .MinBy(spoke => spoke.Score!.Value);
        var balanced = strongest.Score!.Value - 100 < FitnessParameters.RiderTypeMinimumLead;
        return new(spokes, balanced ? null : strongest, balanced, balanced ? null : strongest,
            balanced ? null : development, approximate, null, placed);
    }
}
