using CoreGrind.Core.Activities;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Infrastructure.Plans;

public sealed class ActivatedTrainingPlan
{
    public Guid Id { get; set; }
    public string UserId { get; set; } = "";
    public string Source { get; set; } = "";
    public Guid HubPlanId { get; set; }
    public int HubPlanVersion { get; set; }
    public string Name { get; set; } = "";
    public DateOnly StartDate { get; set; }
    public string?[] WeekFocuses { get; set; } = [];
    public DateTimeOffset CreatedAtUtc { get; set; }
}

public sealed class TrainingCalendarEntry
{
    public Guid Id { get; set; }
    public string UserId { get; set; } = "";
    public Guid? PlanId { get; set; }
    public Guid? PlanSessionId { get; set; }
    public Guid? ActivityId { get; set; }
    public int Position { get; set; }
    public DateOnly OriginalDate { get; set; }
    public DateOnly ScheduledDate { get; set; }
    public string OriginalWorkoutJson { get; set; } = "";
    public string? ReplacementWorkoutJson { get; set; }
    public string Status { get; set; } = "scheduled";
    public int Revision { get; set; } = 1;
}

public sealed class CalendarSubscription
{
    public string UserId { get; set; } = "";
    public string TokenDigest { get; set; } = "";
    public string ProtectedToken { get; set; } = "";
    public DateTimeOffset CreatedAtUtc { get; set; }
    public DateTimeOffset UpdatedAtUtc { get; set; }
}

internal static class TrainingCalendarStorage
{
    public static void Configure(ModelBuilder builder)
    {
        var subscription = builder.Entity<CalendarSubscription>();
        subscription.ToTable("calendar_subscriptions");
        subscription.HasKey(item => item.UserId);
        subscription.Property(item => item.UserId).HasColumnName("user_id");
        subscription.Property(item => item.TokenDigest).HasColumnName("token_digest").HasMaxLength(64);
        subscription.HasIndex(item => item.TokenDigest).IsUnique();
        subscription.Property(item => item.ProtectedToken).HasColumnName("protected_token");
        subscription.Property(item => item.CreatedAtUtc).HasColumnName("created_at_utc");
        subscription.Property(item => item.UpdatedAtUtc).HasColumnName("updated_at_utc");
        subscription.HasOne<AccountUser>().WithMany().HasForeignKey(item => item.UserId).OnDelete(DeleteBehavior.Cascade);

        var plan = builder.Entity<ActivatedTrainingPlan>();
        plan.ToTable("activated_training_plans");
        plan.HasKey(item => item.Id);
        plan.HasAlternateKey(item => new { item.UserId, item.Id });
        plan.Property(item => item.Id).HasColumnName("id").ValueGeneratedNever();
        plan.Property(item => item.UserId).HasColumnName("user_id");
        plan.Property(item => item.Source).HasColumnName("source").HasMaxLength(512);
        plan.Property(item => item.HubPlanId).HasColumnName("hub_plan_id");
        plan.Property(item => item.HubPlanVersion).HasColumnName("hub_plan_version");
        plan.Property(item => item.Name).HasColumnName("name").HasMaxLength(160);
        plan.Property(item => item.StartDate).HasColumnName("start_date");
        plan.Property(item => item.WeekFocuses).HasColumnName("week_focuses");
        plan.Property(item => item.CreatedAtUtc).HasColumnName("created_at_utc");
        plan.HasOne<AccountUser>().WithMany().HasForeignKey(item => item.UserId).OnDelete(DeleteBehavior.Cascade);
        plan.HasOne<HubPlanRevision>().WithMany()
            .HasForeignKey(item => new { item.Source, item.HubPlanId, item.HubPlanVersion }).OnDelete(DeleteBehavior.Restrict);

        var entry = builder.Entity<TrainingCalendarEntry>();
        entry.ToTable("training_calendar_entries");
        entry.HasKey(item => item.Id);
        entry.Property(item => item.Id).HasColumnName("id").ValueGeneratedNever();
        entry.Property(item => item.UserId).HasColumnName("user_id");
        entry.Property(item => item.PlanId).HasColumnName("plan_id");
        entry.Property(item => item.PlanSessionId).HasColumnName("plan_session_id");
        entry.Property(item => item.ActivityId).HasColumnName("activity_id");
        entry.Property(item => item.Position).HasColumnName("position");
        entry.Property(item => item.OriginalDate).HasColumnName("original_date");
        entry.Property(item => item.ScheduledDate).HasColumnName("scheduled_date");
        entry.Property(item => item.OriginalWorkoutJson).HasColumnName("original_workout").HasColumnType("jsonb");
        entry.Property(item => item.ReplacementWorkoutJson).HasColumnName("replacement_workout").HasColumnType("jsonb");
        entry.Property(item => item.Status).HasColumnName("status").HasMaxLength(16);
        entry.Property(item => item.Revision).HasColumnName("revision").IsConcurrencyToken();
        entry.HasIndex(item => new { item.UserId, item.ScheduledDate });
        entry.HasIndex(item => new { item.UserId, item.PlanId, item.PlanSessionId }).IsUnique();
        entry.HasIndex(item => new { item.UserId, item.ActivityId }).IsUnique();
        entry.HasOne<AccountUser>().WithMany().HasForeignKey(item => item.UserId).OnDelete(DeleteBehavior.Cascade);
        entry.HasOne<ActivityEntry>().WithMany().HasForeignKey(item => new { item.UserId, item.ActivityId })
            .OnDelete(DeleteBehavior.NoAction);
        entry.HasOne<ActivatedTrainingPlan>().WithMany()
            .HasForeignKey(item => new { item.UserId, item.PlanId }).HasPrincipalKey(item => new { item.UserId, item.Id })
            .OnDelete(DeleteBehavior.Cascade);
    }
}
