using CoreGrind.Core.Activities;
using CoreGrind.Core.Fitness;

namespace CoreGrind.Core.Tests;

public class PowerProfileTests
{
    private static readonly DateTimeOffset Day = new(2026, 12, 1, 9, 0, 0, TimeSpan.Zero);

    private static ProfileRide Ride(int day, (int Seconds, double Watts)[] curve, FtpAssessment? assessment = null) =>
        new(Guid.NewGuid(), DateOnly.FromDateTime(Day.AddDays(day).UtcDateTime), Day.AddDays(day),
            curve.Select(p => new PowerCurvePoint(p.Seconds, p.Watts, 0)).ToArray(), assessment);

    private static FtpAssessment ProfileTest(params (int Seconds, double? Watts, string Kind)[] points) =>
        new("power-profile", null, null, "result", Profile: points
            .Select(p => new FtpProfilePoint(p.Seconds,
                p.Watts is double watts ? new FtpEffort(0, p.Seconds, watts, "meter", p.Kind) : null,
                p.Watts is null ? "ERG was on during the effort." : null))
            .ToArray());

    private static double At(PowerProfileResult result, int seconds) =>
        result.Points.Single(p => p.DurationSeconds == seconds).AverageWatts;

    [Fact]
    public void Without_a_test_the_best_value_of_every_ride_counts()
    {
        var result = PowerProfile.Build([
            Ride(0, [(60, 400), (300, 320)]),
            Ride(1, [(60, 380), (300, 330)]),
        ]);

        Assert.Null(result.Test);
        Assert.Equal(400, At(result, 60));
        Assert.Equal(330, At(result, 300));
        Assert.All(result.Points, p => Assert.Equal("ride", p.Source));
    }

    [Fact]
    public void A_complete_power_profile_test_resets_the_profile_and_later_rides_only_raise_it()
    {
        var test = Ride(5, [(5, 900), (60, 470), (120, 400), (300, 310), (1200, 250)],
            ProfileTest((5, 900, "physical"), (60, 470, "physical"), (300, 305, "physical"), (1200, 250, "physical")));
        var result = PowerProfile.Build([
            Ride(0, [(60, 500), (300, 340), (1200, 270)]),
            test,
            Ride(7, [(60, 480), (300, 290)]),
        ]);

        Assert.Equal(test.ActivityId, result.Test!.ActivityId);
        Assert.Equal(480, At(result, 60));
        Assert.Equal("ride", result.Points.Single(p => p.DurationSeconds == 60).Source);
        Assert.Equal(310, At(result, 300));
        Assert.Equal("test", result.Points.Single(p => p.DurationSeconds == 300).Source);
        Assert.Equal(250, At(result, 1200));
        Assert.Equal("test", result.Points.Single(p => p.DurationSeconds == 1200).Source);
        Assert.Equal(400, At(result, 120));
        Assert.Equal("ride", result.Points.Single(p => p.DurationSeconds == 120).Source);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void An_incomplete_or_simulated_test_counts_as_an_ordinary_ride(bool simulated)
    {
        var assessment = simulated
            ? ProfileTest((300, 300, "virtual"), (1200, 240, "virtual"))
            : ProfileTest((300, 300, "physical"), (1200, null, "physical"));
        var result = PowerProfile.Build([
            Ride(0, [(300, 340)]),
            Ride(5, [(300, 300)], assessment),
        ]);

        Assert.Null(result.Test);
        Assert.Equal(340, At(result, 300));
    }

    [Fact]
    public void Critical_power_fits_the_tested_five_and_twenty_minute_values()
    {
        var test = Ride(5, [(300, 320), (1200, 260)],
            ProfileTest((300, 320, "physical"), (1200, 260, "physical")));
        var result = PowerProfile.Build([Ride(0, [(300, 360), (1200, 280)]), test]);

        var model = CriticalPower.Fit(result.Points.Select(p => ((double)p.DurationSeconds, p.AverageWatts)))!;

        // Two points fit exactly: CP = (260·1200 − 320·300) / 900 = 240 W, W′ = (320 − 240) · 300 = 24 kJ.
        Assert.Equal(240, model.CriticalPowerWatts, 6);
        Assert.Equal(24000, model.WPrimeJoules, 6);
    }
}
