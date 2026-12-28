using CoreGrind.Core.Fitness;

namespace CoreGrind.Core.Tests;

public class TrainingLoadModelTests
{
    private static readonly DateOnly Start = new(2026, 12, 1);

    [Fact]
    public void Constant_daily_stress_builds_fatigue_faster_than_fitness()
    {
        var stress = Enumerable.Range(0, 42).ToDictionary(day => Start.AddDays(day), _ => 100d);
        var days = TrainingLoadModel.Daily(stress, Start, Start.AddDays(41));

        Assert.Equal(42, days.Count);
        Assert.Equal(100d / 42, days[0].Fitness, 10);
        Assert.Equal(100d / 7, days[0].Fatigue, 10);
        Assert.Equal(0d, days[0].Form);
        Assert.Equal(100 * (1 - Math.Pow(41d / 42, 42)), days[^1].Fitness, 6);
        Assert.True(days[^1].Fatigue > days[^1].Fitness);
    }

    [Fact]
    public void Form_is_the_previous_days_balance_and_rest_restores_it()
    {
        var days = TrainingLoadModel.Daily(new Dictionary<DateOnly, double> { [Start] = 140 }, Start, Start.AddDays(7));

        Assert.Equal(140d, days[0].TrainingStressScore);
        Assert.Equal(0d, days[1].TrainingStressScore);
        Assert.Equal(days[0].Fitness - days[0].Fatigue, days[1].Form, 10);
        Assert.True(days[7].Form > days[1].Form);
    }

    [Fact]
    public void Empty_ranges_and_unusable_stress_values_add_nothing()
    {
        Assert.Empty(TrainingLoadModel.Daily(new Dictionary<DateOnly, double>(), Start, Start.AddDays(-1)));
        var days = TrainingLoadModel.Daily(new Dictionary<DateOnly, double> { [Start] = double.NaN }, Start, Start);
        Assert.Equal(0d, days[0].Fitness);
        Assert.Equal(0d, days[0].TrainingStressScore);
    }
}
