namespace CoreGrind.Core.Workouts;

/// <summary>
/// One revision of a workout someone other than the rider made available: a rider publication, an official
/// CoreGrind workout, or a synced CoreGrind Hub revision. The revision that is not unpublished is the one listed.
/// </summary>
public sealed class SharedWorkout
{
    public Guid Id { get; set; } = Guid.CreateVersion7();
    /// <summary>Stable identity across revisions; the Hub workout id for Hub rows.</summary>
    public Guid PublicationId { get; set; }
    public Guid? OriginalId { get; set; }
    public string Name { get; set; } = "";
    public string NormalizedName { get; set; } = "";
    public string DefinitionJson { get; set; } = "{}";
    public double DurationSeconds { get; set; }
    public DateTimeOffset PublishedAtUtc { get; set; }
    public DateTimeOffset? UnpublishedAtUtc { get; set; }

    /// <summary>Hub base URL for synced Hub revisions; null for rider publications and official workouts.</summary>
    public string? HubSource { get; set; }
    public int? HubVersion { get; set; }
    /// <summary>The validated Hub catalog entry. Null while a Hub revision waits to be downloaded.</summary>
    public string? HubEntryJson { get; set; }
    public string? Author { get; set; }
    public string? ContentHash { get; set; }
    public bool Retracted { get; set; }
    public DateTimeOffset? LastAttemptUtc { get; set; }
    public string? Issue { get; set; }
}
