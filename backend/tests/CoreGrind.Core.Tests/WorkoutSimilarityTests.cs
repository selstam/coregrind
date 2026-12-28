using System.Text.Json;
using CoreGrind.Core.Workouts;

namespace CoreGrind.Core.Tests;

public sealed class WorkoutSimilarityTests
{
    [Fact]
    public void Ranks_candidates_in_the_order_defined_by_the_shared_Hub_fixture()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "Fixtures", "workout-similarity.json");
        var fixture = JsonSerializer.Deserialize<Fixture>(File.ReadAllText(path), new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        foreach (var test in fixture.Cases)
        {
            var ranked = test.Candidates.OrderBy(candidate => WorkoutSimilarity.Rank(test.Target,
                    new(candidate.DurationSeconds, candidate.IntensityFactor, candidate.Difficulty)))
                .ThenBy(candidate => candidate.Id, StringComparer.Ordinal).Select(candidate => candidate.Id);
            Assert.Equal(test.Expected, ranked);
        }
    }

    private sealed record Fixture(Case[] Cases);
    private sealed record Case(WorkoutSimilarityMetrics Target, Candidate[] Candidates, string[] Expected);
    private sealed record Candidate(string Id, double DurationSeconds, double? IntensityFactor, string? Difficulty);
}
