namespace CoreGrind.Core.Fitness;

/// <summary>
/// One day of the training load model. Fitness and fatigue are the values after the day's stress;
/// form is fitness minus fatigue at the start of the day, so it reflects how rested the rider was before riding.
/// </summary>
public sealed record DailyLoad(DateOnly Date, double TrainingStressScore, double Fitness, double Fatigue, double Form);

/// <summary>
/// Exponentially weighted training load (ADR 0042). The averaging periods are in <see cref="FitnessParameters"/>.
/// </summary>
public static class TrainingLoadModel
{
    /// <summary>Calculates every day from <paramref name="from"/> through <paramref name="through"/>.
    /// Days without an entry in <paramref name="stress"/> count as rest days.</summary>
    public static IReadOnlyList<DailyLoad> Daily(IReadOnlyDictionary<DateOnly, double> stress, DateOnly from,
        DateOnly through, double initialFitness = 0, double initialFatigue = 0)
    {
        if (through < from) return [];
        var days = new List<DailyLoad>(through.DayNumber - from.DayNumber + 1);
        double fitness = initialFitness, fatigue = initialFatigue;
        for (var day = from.DayNumber; day <= through.DayNumber; day++)
        {
            var date = DateOnly.FromDayNumber(day);
            var form = fitness - fatigue;
            var tss = stress.TryGetValue(date, out var value) && double.IsFinite(value) && value > 0 ? value : 0;
            fitness += (tss - fitness) / FitnessParameters.FitnessDays;
            fatigue += (tss - fatigue) / FitnessParameters.FatigueDays;
            days.Add(new(date, tss, fitness, fatigue, form));
        }
        return days;
    }
}
