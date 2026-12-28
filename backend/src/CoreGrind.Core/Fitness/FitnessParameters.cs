namespace CoreGrind.Core.Fitness;

/// <summary>
/// The fitness model's tunable values, gathered in one place (ADR 0042). They are code, not settings:
/// stored per-ride results must all come from the same values. When a value that affects stored ride
/// metrics changes, raise <see cref="MetricsVersion"/> so every ride is recalculated after the next startup.
/// </summary>
public static class FitnessParameters
{
    /// <summary>Version of the stored per-ride metrics (TSS and power curve).
    /// Raise when <see cref="RecordedPowerGapSeconds"/>, <see cref="ImportedPowerGapShare"/> or
    /// <see cref="PowerCurveDurations"/> changes, or when their calculations change.
    /// Version 2 (2026-12-16) adds 4 min, 6 min, 2 h and 3 h for the rider profile.</summary>
    public const int MetricsVersion = 2;

    // Training load

    /// <summary>Days in the exponentially weighted fitness average (chronic load).</summary>
    public const int FitnessDays = 42;

    /// <summary>Days in the exponentially weighted fatigue average (acute load).</summary>
    public const int FatigueDays = 7;

    /// <summary>Active seconds without measured power that a ride recorded in CoreGrind may have and still get a TSS.</summary>
    public const double RecordedPowerGapSeconds = 2.5;

    /// <summary>Share of active time without measured power that an imported ride may have and still get a TSS.
    /// Devices lose up to a second at each timer stop and start; outdoor rides stop often.</summary>
    public const double ImportedPowerGapShare = 0.02;

    // Power profile

    /// <summary>Durations, in seconds, stored in each ride's power curve.</summary>
    public static IReadOnlyList<int> PowerCurveDurations { get; } =
        Array.AsReadOnly(new[] { 1, 5, 10, 15, 30, 60, 120, 180, 240, 300, 360, 480, 600, 1200, 1800, 3600, 7200, 10800 });

    /// <summary>Shortest effort, in seconds, used to fit critical power and W′.</summary>
    public const double CriticalPowerMinimumSeconds = 120;

    /// <summary>Longest effort, in seconds, used to fit critical power and W′.</summary>
    public const double CriticalPowerMaximumSeconds = 1200;

    /// <summary>The longest effort in a critical power fit must be at least this many times the shortest.</summary>
    public const double CriticalPowerDurationRatio = 2;

    // Assessment tests (ADR 0043)

    /// <summary>FTP as a share of the best one-minute power (MAP) in a ramp test.</summary>
    public const double RampFtpFactor = 0.75;

    /// <summary>FTP as a share of a 20-minute test effort.</summary>
    public const double TwentyMinuteFtpFactor = 0.95;

    /// <summary>FTP as a share of the average power at the Baseline Test's heart-rate limit.</summary>
    public const double HeartRateEffortFtpFactor = 1.0;

    /// <summary>Final part of the heart-rate-limited effort that gives the threshold heart rate and its FTP estimate.</summary>
    public const double HeartRateEffortScoredSeconds = 600;

    /// <summary>Share of the scored heart-rate seconds that must have heart-rate samples.</summary>
    public const double HeartRateCoverageShare = 0.9;

    /// <summary>Seconds a trainer may take to release ERG at the start of an ERG-off test effort.</summary>
    public const double TestErgReleaseSeconds = 3;

    /// <summary>Power Profile Test efforts up to this long are sprints, scored by their best <see cref="SprintSeconds"/>.</summary>
    public const double SprintMaximumSeconds = 30;

    /// <summary>Duration of the sprint power point.</summary>
    public const int SprintSeconds = 5;

    // Rider profile (ADR 0044)

    /// <summary>
    /// The balanced power curve the rider profile compares against: power as a multiple of FTP at 5 s, 1 min and 5 min
    /// for a rider who is equally strong at every duration, by FTP level in W/kg. The shape changes with level:
    /// short-duration power grows less with training than threshold power. Derived as ratios from the power profile of
    /// Allen and Coggan (Training and Racing with a Power Meter); only these ratios are used, never the W/kg levels.
    /// Men and women give nearly the same ratios. Values between levels are interpolated.
    /// </summary>
    public static IReadOnlyList<(double FtpWattsPerKg, double FiveSeconds, double OneMinute, double FiveMinutes)>
        BalancedCurveByLevel { get; } = Array.AsReadOnly(new[]
    {
        (2.2, 5.07, 2.75, 1.23),
        (3.1, 4.54, 2.33, 1.20),
        (4.2, 4.17, 2.03, 1.18),
        (5.9, 3.89, 1.80, 1.16),
    });

    /// <summary>Balanced power as a multiple of FTP for the long durations: 20 min, 1 h, 2 h and 3 h.</summary>
    public static IReadOnlyList<(int Seconds, double RatioToFtp)> BalancedLongDurations { get; } = Array.AsReadOnly(new[]
    {
        (1200, 1 / TwentyMinuteFtpFactor),
        (3600, 1.0),
        (7200, 0.88),
        (10800, 0.80),
    });

    /// <summary>FTP level used for the balanced curve when the profile has no weight or FTP.</summary>
    public const double DefaultFtpWattsPerKg = 3.1;

    /// <summary>Points above the rider's own average (100) the strongest duration needs before it names a rider type;
    /// below this the rider is a balanced all-rounder.</summary>
    public const double RiderTypeMinimumLead = 5;

    /// <summary>Profile durations that need a value before a rider type is determined.</summary>
    public const int RiderTypeMinimumDurations = 8;

    /// <summary>Longest duration that can be named as the rider's area to develop. Longer best efforts come from
    /// ordinary long rides and are rarely maximal, so a low value there says little.</summary>
    public const int RiderTypeDevelopmentMaximumSeconds = 3600;

    // FIT import

    /// <summary>Share of the shorter ride's duration two rides must overlap before an import asks whether
    /// it is the same ride recorded twice.</summary>
    public const double DuplicateRideOverlapShare = 0.5;
}
