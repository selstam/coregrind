using CoreGrind.Core.Fitness;

namespace CoreGrind.Core.Tests;

public class RiderTypeTests
{
    private static readonly int[] Durations = RiderTypes.Spokes.Select(spoke => spoke.Seconds).ToArray();

    /// <summary>A curve that is exactly balanced for its FTP level, with optional changes in watts.</summary>
    private static ProfilePoint[] Curve(double ftp, double weight, params (int Seconds, double Watts)[] changes) =>
        Durations.Select(seconds => new ProfilePoint(seconds,
                changes.Any(change => change.Seconds == seconds)
                    ? changes.Single(change => change.Seconds == seconds).Watts
                    : ftp * RiderTypes.BalancedRatio(seconds, ftp / weight),
                Guid.Empty, new DateOnly(2026, 12, 16), "ride"))
            .ToArray();

    [Fact]
    public void The_balanced_curve_follows_the_level_and_the_long_durations()
    {
        Assert.Equal(5.07, RiderTypes.BalancedRatio(5, 1.5), 6);
        Assert.Equal(4.17, RiderTypes.BalancedRatio(5, 4.2), 6);
        Assert.Equal((4.54 + 4.17) / 2, RiderTypes.BalancedRatio(5, 3.65), 6);
        Assert.Equal(1 / 0.95, RiderTypes.BalancedRatio(1200, 3.1), 6);
        Assert.Equal(0.80, RiderTypes.BalancedRatio(10800, 3.1), 6);
        Assert.InRange(RiderTypes.BalancedRatio(10, 3.1), 2.33, 4.54);
    }

    [Fact]
    public void A_balanced_rider_is_an_all_rounder_with_every_duration_at_100()
    {
        var result = RiderTypes.Determine(Curve(250, 75), 250, 75);

        Assert.True(result.Balanced);
        Assert.Null(result.Type);
        Assert.All(result.Spokes, spoke => Assert.Equal(100, spoke.Score!.Value, 6));
    }

    [Fact]
    public void A_big_sprint_on_a_low_ftp_is_a_power_sprinter()
    {
        var result = RiderTypes.Determine(Curve(100, 75, (10, 1000)), 100, 75);

        Assert.False(result.Balanced);
        Assert.Equal("powerSprinter", result.Type!.Type);
        Assert.Equal("sprinter", result.Type.Group);
        Assert.True(result.Type.Score > 200);
    }

    [Fact]
    public void Strength_and_development_ignore_long_rides_for_the_weakness()
    {
        var curve = Curve(250, 75, (240, 250 * RiderTypes.BalancedRatio(240, 3.33) * 1.3),
            (600, 250 * RiderTypes.BalancedRatio(600, 3.33) * 0.85), (10800, 120));

        var result = RiderTypes.Determine(curve, 250, 75);

        Assert.Equal("puncheur", result.Strength!.Type);
        Assert.Equal("climber", result.Development!.Type);
    }

    [Fact]
    public void Cp_and_ftp_are_placed_on_the_profile_without_changing_the_type()
    {
        var curve = Curve(250, 75);

        var result = RiderTypes.Determine(curve, 250, 75, [("cp", 250, null), ("ftp", 340, "profile")]);

        Assert.True(result.Balanced);
        Assert.Equal(100, result.References.Single(reference => reference.Kind == "cp").Score!.Value, 6);
        Assert.Equal(136, result.References.Single(reference => reference.Kind == "ftp").Score!.Value, 6);
        Assert.All(result.Spokes, spoke => Assert.Equal(100, spoke.Score!.Value, 6));
    }

    [Fact]
    public void Missing_weight_uses_the_default_level_and_missing_durations_give_no_type()
    {
        var approximate = RiderTypes.Determine(Curve(250, 75), 250, null);
        Assert.True(approximate.Approximate);

        var sparse = RiderTypes.Determine(Curve(250, 75).Where(point => point.DurationSeconds <= 300).ToArray(), 250, 75);
        Assert.Equal("notEnoughData", sparse.Reason);
        Assert.Null(sparse.Type);
        Assert.All(sparse.Spokes, spoke => Assert.Null(spoke.Score));
    }
}
