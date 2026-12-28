using CoreGrind.Core.Fitness;

namespace CoreGrind.Core.Tests;

public class CriticalPowerTests
{
    private static double Model(double seconds) => 250 + 20000 / seconds;

    [Fact]
    public void Recovers_critical_power_and_w_prime_from_exact_efforts()
    {
        var model = CriticalPower.Fit(new[] { 180d, 300, 720, 1200 }.Select(seconds => (seconds, Model(seconds))));

        Assert.NotNull(model);
        Assert.Equal(250, model.CriticalPowerWatts, 6);
        Assert.Equal(20000, model.WPrimeJoules, 3);
        Assert.Equal(Model(480), model.PowerAt(480), 6);
    }

    [Fact]
    public void Uses_only_efforts_between_two_and_twenty_minutes()
    {
        var efforts = new[] { (5d, 950d), (60d, 480d), (300d, Model(300)), (1200d, Model(1200)), (3600d, 150d) };
        var model = CriticalPower.Fit(efforts);

        Assert.NotNull(model);
        Assert.Equal(250, model.CriticalPowerWatts, 6);
    }

    [Fact]
    public void Needs_two_durations_far_enough_apart()
    {
        Assert.Null(CriticalPower.Fit([(300d, 280d)]));
        Assert.Null(CriticalPower.Fit([(180d, Model(180)), (300d, Model(300))]));
        Assert.NotNull(CriticalPower.Fit([(180d, Model(180)), (360d, Model(360))]));
    }

    [Fact]
    public void Rejects_efforts_that_describe_no_plausible_model()
    {
        // Longer efforts that are stronger than shorter ones give a negative W′.
        Assert.Null(CriticalPower.Fit([(180d, 200d), (1200d, 260d)]));
    }
}
