using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Infrastructure.Plans;

public sealed class HubSyncCursor
{
    public string Source { get; set; } = "";
    public long Sequence { get; set; }
    public DateTimeOffset? LastSuccessfulSyncAtUtc { get; set; }
}

public sealed class HubPlanRevision
{
    public string Source { get; set; } = "";
    public Guid Id { get; set; }
    public int Version { get; set; }
    public bool IsCurrent { get; set; }
    public bool Retracted { get; set; }
    public bool Blocked { get; set; }
    public string? Issue { get; set; }
    public DateTimeOffset LastAttemptUtc { get; set; } = DateTimeOffset.UnixEpoch;
    public string? Name { get; set; }
    public string? ContentHash { get; set; }
    public string? EntryJson { get; set; }
    public int RequiredWorkoutCount { get; set; }
}

public sealed class HubPlanWorkout
{
    public string Source { get; set; } = "";
    public Guid PlanId { get; set; }
    public int PlanVersion { get; set; }
    public Guid WorkoutId { get; set; }
    public int WorkoutVersion { get; set; }
}

internal static class HubPlanStorage
{
    public static void Configure(ModelBuilder builder)
    {
        var cursor = builder.Entity<HubSyncCursor>();
        cursor.ToTable("hub_sync_cursors");
        cursor.HasKey(item => item.Source);
        cursor.Property(item => item.Source).HasColumnName("source").HasMaxLength(512);
        cursor.Property(item => item.Sequence).HasColumnName("sequence");
        cursor.Property(item => item.LastSuccessfulSyncAtUtc).HasColumnName("last_successful_sync_at_utc");

        var plan = builder.Entity<HubPlanRevision>();
        plan.ToTable("hub_plan_revisions");
        plan.HasKey(item => new { item.Source, item.Id, item.Version });
        plan.Property(item => item.Source).HasColumnName("source").HasMaxLength(512);
        plan.Property(item => item.Id).HasColumnName("id");
        plan.Property(item => item.Version).HasColumnName("version");
        plan.Property(item => item.IsCurrent).HasColumnName("is_current");
        plan.Property(item => item.Retracted).HasColumnName("retracted");
        plan.Property(item => item.Blocked).HasColumnName("blocked");
        plan.Property(item => item.Issue).HasColumnName("issue").HasMaxLength(256);
        plan.Property(item => item.LastAttemptUtc).HasColumnName("last_attempt_at_utc");
        plan.Property(item => item.Name).HasColumnName("name").HasMaxLength(160);
        plan.Property(item => item.ContentHash).HasColumnName("content_hash").HasMaxLength(71);
        plan.Property(item => item.EntryJson).HasColumnName("entry").HasColumnType("json");
        plan.Property(item => item.RequiredWorkoutCount).HasColumnName("required_workout_count");
        plan.HasIndex(item => new { item.Source, item.IsCurrent });

        var link = builder.Entity<HubPlanWorkout>();
        link.ToTable("hub_plan_workouts");
        link.HasKey(item => new { item.Source, item.PlanId, item.PlanVersion, item.WorkoutId, item.WorkoutVersion });
        link.Property(item => item.Source).HasColumnName("source").HasMaxLength(512);
        link.Property(item => item.PlanId).HasColumnName("plan_id");
        link.Property(item => item.PlanVersion).HasColumnName("plan_version");
        link.Property(item => item.WorkoutId).HasColumnName("workout_id");
        link.Property(item => item.WorkoutVersion).HasColumnName("workout_version");
        link.HasOne<HubPlanRevision>().WithMany().HasForeignKey(item => new { item.Source, item.PlanId, item.PlanVersion });
        // Exact workout revisions live in shared_workouts (hub_source, publication_id, hub_version).
        link.HasIndex(item => new { item.Source, item.WorkoutId, item.WorkoutVersion });
    }
}
