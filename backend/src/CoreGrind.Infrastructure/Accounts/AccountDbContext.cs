using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using CoreGrind.Core.Profiles;
using CoreGrind.Core.Workouts;
using CoreGrind.Core.Activities;
using CoreGrind.Infrastructure.Email;
using CoreGrind.Infrastructure.Plans;

namespace CoreGrind.Infrastructure.Accounts;

public sealed class AccountUser : IdentityUser
{
    public bool EmailConfirmationRequired { get; set; }

    /// <summary>Null when the account predates this value and no early activity could date it.</summary>
    public DateTimeOffset? RegisteredAtUtc { get; set; }
}

public sealed class AccountDbContext(DbContextOptions<AccountDbContext> options)
    : IdentityDbContext<AccountUser>(options)
{
    public DbSet<RiderProfile> RiderProfiles => Set<RiderProfile>();
    public DbSet<ProfileAvatar> ProfileAvatars => Set<ProfileAvatar>();
    public DbSet<FriendRequest> FriendRequests => Set<FriendRequest>();
    public DbSet<MeasurementChange> MeasurementChanges => Set<MeasurementChange>();
    public DbSet<LibraryEntry> LibraryEntries => Set<LibraryEntry>();
    public DbSet<SharedWorkout> SharedWorkouts => Set<SharedWorkout>();
    public DbSet<ActivityEntry> Activities => Set<ActivityEntry>();
    public DbSet<RideCheerState> RideCheers => Set<RideCheerState>();
    public DbSet<RideCheerRequest> RideCheerRequests => Set<RideCheerRequest>();

    public DbSet<ActivityDelivery> ActivityDeliveries => Set<ActivityDelivery>();
    public DbSet<IntegrationConnection> IntegrationConnections => Set<IntegrationConnection>();
    public DbSet<ConnectionDiagnostic> ConnectionDiagnostics => Set<ConnectionDiagnostic>();
    public DbSet<ActivityBluetoothDebugBatch> ActivityBluetoothDebugBatches => Set<ActivityBluetoothDebugBatch>();
    public DbSet<AccountSignIn> AccountSignIns => Set<AccountSignIn>();
    public DbSet<AccountSignInFailure> AccountSignInFailures => Set<AccountSignInFailure>();
    public DbSet<RevokedBrowserSession> RevokedBrowserSessions => Set<RevokedBrowserSession>();
    public DbSet<AccountLastActive> AccountActivity => Set<AccountLastActive>();
    public DbSet<SystemSetting> SystemSettings => Set<SystemSetting>();
    public DbSet<InvitationTicket> InvitationTickets => Set<InvitationTicket>();
    public DbSet<EmailTemplate> EmailTemplates => Set<EmailTemplate>();
    public DbSet<FirstWorkoutEmailClaim> FirstWorkoutEmailClaims => Set<FirstWorkoutEmailClaim>();
    public DbSet<FirstWorkoutReminderClaim> FirstWorkoutReminderClaims => Set<FirstWorkoutReminderClaim>();
    public DbSet<InactivityReminder> InactivityReminders => Set<InactivityReminder>();
    public DbSet<HubSyncCursor> HubSyncCursors => Set<HubSyncCursor>();
    public DbSet<HubPlanRevision> HubPlanRevisions => Set<HubPlanRevision>();
    public DbSet<HubPlanWorkout> HubPlanWorkouts => Set<HubPlanWorkout>();
    public DbSet<ActivatedTrainingPlan> ActivatedTrainingPlans => Set<ActivatedTrainingPlan>();
    public DbSet<TrainingCalendarEntry> TrainingCalendarEntries => Set<TrainingCalendarEntry>();
    public DbSet<CalendarSubscription> CalendarSubscriptions => Set<CalendarSubscription>();
    public DbSet<EmailPreference> EmailPreferences => Set<EmailPreference>();

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);
        HubPlanStorage.Configure(builder);
        TrainingCalendarStorage.Configure(builder);
        builder.Entity<AccountUser>().Property(user => user.EmailConfirmationRequired)
            .HasColumnName("email_confirmation_required").HasDefaultValue(false);
        builder.Entity<AccountUser>().Property(user => user.RegisteredAtUtc).HasColumnName("registered_at_utc");
        var emailTemplate = builder.Entity<EmailTemplate>();
        emailTemplate.ToTable("email_templates", table =>
            table.HasCheckConstraint("ck_email_templates_locale",
                "locale ~ '^[a-z]{2,8}(-[a-z0-9]{1,8})*$'"));
        emailTemplate.HasKey(t => new { t.Key, t.Locale });
        emailTemplate.Property(t => t.Key).HasColumnName("template_key").HasMaxLength(64);
        emailTemplate.Property(t => t.Locale).HasColumnName("locale").HasMaxLength(35);
        emailTemplate.Property(t => t.Subject).HasColumnName("subject").HasMaxLength(255);
        emailTemplate.Property(t => t.HtmlBody).HasColumnName("html_body");
        emailTemplate.Property(t => t.TextBody).HasColumnName("text_body");

        var emailPreference = builder.Entity<EmailPreference>();
        emailPreference.ToTable("email_preferences");
        emailPreference.HasKey(p => new { p.UserId, p.Category });
        emailPreference.HasOne<AccountUser>().WithMany().HasForeignKey(p => p.UserId)
            .OnDelete(DeleteBehavior.Cascade);
        emailPreference.Property(p => p.UserId).HasColumnName("user_id");
        emailPreference.Property(p => p.Category).HasColumnName("category").HasMaxLength(32);
        emailPreference.Property(p => p.Enabled).HasColumnName("enabled");

        var firstWorkoutEmailClaim = builder.Entity<FirstWorkoutEmailClaim>();
        firstWorkoutEmailClaim.ToTable("first_workout_email_claims");
        firstWorkoutEmailClaim.HasKey(claim => claim.UserId);
        firstWorkoutEmailClaim.Property(claim => claim.UserId).HasColumnName("user_id");
        firstWorkoutEmailClaim.Property(claim => claim.ClaimedAtUtc).HasColumnName("claimed_at_utc");
        firstWorkoutEmailClaim.HasOne<AccountUser>().WithMany().HasForeignKey(claim => claim.UserId)
            .OnDelete(DeleteBehavior.Cascade);

        var firstWorkoutReminderClaim = builder.Entity<FirstWorkoutReminderClaim>();
        firstWorkoutReminderClaim.ToTable("first_workout_reminder_claims");
        firstWorkoutReminderClaim.HasKey(claim => claim.UserId);
        firstWorkoutReminderClaim.Property(claim => claim.UserId).HasColumnName("user_id");
        firstWorkoutReminderClaim.Property(claim => claim.ClaimedAtUtc).HasColumnName("claimed_at_utc");
        firstWorkoutReminderClaim.HasOne<AccountUser>().WithMany().HasForeignKey(claim => claim.UserId)
            .OnDelete(DeleteBehavior.Cascade);

        var inactivityReminder = builder.Entity<InactivityReminder>();
        inactivityReminder.ToTable("inactivity_reminders");
        inactivityReminder.HasKey(reminder => reminder.UserId);
        inactivityReminder.Property(reminder => reminder.UserId).HasColumnName("user_id");
        inactivityReminder.Property(reminder => reminder.LastSentAtUtc).HasColumnName("last_sent_at_utc");
        inactivityReminder.Property(reminder => reminder.SentCount).HasColumnName("sent_count");
        inactivityReminder.HasOne<AccountUser>().WithMany().HasForeignKey(reminder => reminder.UserId)
            .OnDelete(DeleteBehavior.Cascade);

        var setting = builder.Entity<SystemSetting>();
        setting.ToTable("system_settings", table =>
        {
            table.HasCheckConstraint("ck_system_settings_open_registration_boolean",
                $"key <> '{SystemSetting.OpenRegistrationKey}' OR jsonb_typeof(value) = 'boolean'");
            table.HasCheckConstraint("ck_system_settings_instance_name",
                $"key <> '{SystemSetting.InstanceNameKey}' OR (jsonb_typeof(value) = 'string' AND " +
                $"char_length(trim(value #>> '{{}}')) BETWEEN 1 AND {SystemSetting.InstanceNameMaxLength} " +
                "AND (value #>> '{}') !~ '[[:cntrl:]]')");
        });
        setting.HasKey(s => s.Key);
        setting.Property(s => s.Key).HasColumnName("key").HasMaxLength(128);
        setting.Property(s => s.ValueJson).HasColumnName("value").HasColumnType("jsonb");
        setting.HasData(new SystemSetting { Key = SystemSetting.OpenRegistrationKey });
        setting.HasData(new SystemSetting { Key = SystemSetting.InstanceNameKey });

        var invitation = builder.Entity<InvitationTicket>();
        invitation.ToTable("invitation_tickets", table => table.HasCheckConstraint(
            "ck_invitation_ticket_status",
            "(redeemed_at_utc IS NULL) = (redeemed_by_username IS NULL) AND " +
            "(redeemed_at_utc IS NULL OR revoked_at_utc IS NULL)"));
        invitation.HasKey(t => t.Id);
        invitation.Property(t => t.Id).HasColumnName("id").ValueGeneratedNever();
        invitation.Property(t => t.Digest).HasColumnName("digest").HasMaxLength(64);
        invitation.HasIndex(t => t.Digest).IsUnique();
        invitation.Property(t => t.CreatedAtUtc).HasColumnName("created_at_utc");
        invitation.Property(t => t.RedeemedAtUtc).HasColumnName("redeemed_at_utc");
        invitation.Property(t => t.RedeemedByUsername).HasColumnName("redeemed_by_username").HasMaxLength(256);
        invitation.Property(t => t.RevokedAtUtc).HasColumnName("revoked_at_utc");

        var signIn = builder.Entity<AccountSignIn>();
        signIn.ToTable("account_sign_ins");
        signIn.HasKey(s => s.Id);
        signIn.Property(s => s.Id).HasColumnName("id").ValueGeneratedNever();
        signIn.Property(s => s.UserId).HasColumnName("user_id");
        signIn.Property(s => s.SignedInAtUtc).HasColumnName("signed_in_at_utc");
        signIn.Property(s => s.Kind).HasColumnName("kind").HasMaxLength(16);
        signIn.Property(s => s.ClientIp).HasColumnName("client_ip").HasColumnType("inet");
        signIn.Property(s => s.BrowserFamily).HasColumnName("browser_family").HasMaxLength(24);
        signIn.Property(s => s.BrowserMajorVersion).HasColumnName("browser_major_version");
        signIn.Property(s => s.OperatingSystem).HasColumnName("operating_system").HasMaxLength(24);
        signIn.HasOne<AccountUser>().WithMany().HasForeignKey(s => s.UserId).OnDelete(DeleteBehavior.Cascade);
        signIn.HasIndex(s => s.SignedInAtUtc);
        signIn.HasIndex(s => new { s.UserId, s.SignedInAtUtc });

        var revokedSession = builder.Entity<RevokedBrowserSession>();
        revokedSession.ToTable("revoked_browser_sessions");
        revokedSession.HasKey(session => session.TicketDigest);
        revokedSession.Property(session => session.TicketDigest).HasColumnName("ticket_digest").HasMaxLength(64);
        revokedSession.Property(session => session.ExpiresAtUtc).HasColumnName("expires_at_utc");
        revokedSession.HasIndex(session => session.ExpiresAtUtc);

        var failure = builder.Entity<AccountSignInFailure>();
        failure.ToTable("account_sign_in_failures");
        failure.HasKey(f => new { f.UserId, f.ClientKey });
        failure.Property(f => f.UserId).HasColumnName("user_id");
        failure.Property(f => f.ClientKey).HasColumnName("client_key").HasMaxLength(64);
        failure.Property(f => f.FailedAtUtc).HasColumnName("failed_at_utc");
        failure.Property(f => f.LastFailedAtUtc).HasColumnName("last_failed_at_utc");
        failure.Property(f => f.LockedUntilUtc).HasColumnName("locked_until_utc");
        failure.HasOne<AccountUser>().WithMany().HasForeignKey(f => f.UserId).OnDelete(DeleteBehavior.Cascade);
        failure.HasIndex(f => f.LastFailedAtUtc);

        var lastActive = builder.Entity<AccountLastActive>();
        lastActive.ToTable("account_last_active");
        lastActive.HasKey(a => a.UserId);
        lastActive.Property(a => a.UserId).HasColumnName("user_id");
        lastActive.Property(a => a.LastActiveAtUtc).HasColumnName("last_active_at_utc");
        lastActive.Property(a => a.LastSignedInAtUtc).HasColumnName("last_signed_in_at_utc");
        lastActive.HasOne<AccountUser>().WithOne().HasForeignKey<AccountLastActive>(a => a.UserId)
            .OnDelete(DeleteBehavior.Cascade);

        var cheer = builder.Entity<RideCheerState>();
        cheer.ToTable("ride_cheers");
        cheer.HasKey(c => new { c.OwnerId, c.Id });
        cheer.Property(c => c.Id).HasColumnName("id").ValueGeneratedNever();
        cheer.Property(c => c.OwnerId).HasColumnName("owner_id");
        cheer.Property(c => c.StartedAtUtc).HasColumnName("started_at_utc");
        cheer.Property(c => c.Total).HasColumnName("total");
        cheer.Property(c => c.Ended).HasColumnName("ended");
        cheer.HasOne<AccountUser>().WithMany().HasForeignKey(c => c.OwnerId).OnDelete(DeleteBehavior.Cascade);
        var request = builder.Entity<RideCheerRequest>();
        request.ToTable("ride_cheer_requests");
        request.HasKey(c => new { c.OwnerId, c.RideId, c.ViewerId, c.RequestId });
        request.Property(c => c.RideId).HasColumnName("ride_id");
        request.Property(c => c.OwnerId).HasColumnName("owner_id");
        request.Property(c => c.ViewerId).HasColumnName("viewer_id");
        request.Property(c => c.RequestId).HasColumnName("request_id");
        request.Property(c => c.AcceptedAtUtc).HasColumnName("accepted_at_utc");
        request.HasIndex(c => new { c.OwnerId, c.RideId, c.ViewerId, c.AcceptedAtUtc });
        request.HasOne<RideCheerState>().WithMany().HasForeignKey(c => new { c.OwnerId, c.RideId })
            .OnDelete(DeleteBehavior.Cascade);
        request.HasOne<AccountUser>().WithMany().HasForeignKey(c => c.ViewerId).OnDelete(DeleteBehavior.Cascade);
        var diagnostic = builder.Entity<ConnectionDiagnostic>();
        diagnostic.ToTable("connection_diagnostics");
        diagnostic.HasKey(d => d.Id);
        diagnostic.Property(d => d.Id).HasColumnName("id").ValueGeneratedNever();
        diagnostic.Property(d => d.Kind).HasColumnName("kind").HasMaxLength(32);
        diagnostic.Property(d => d.OccurredAtUtc).HasColumnName("occurred_at_utc");
        diagnostic.Property(d => d.ReceivedAtUtc).HasColumnName("received_at_utc");
        diagnostic.Property(d => d.Profile).HasColumnName("profile").HasMaxLength(24);
        diagnostic.Property(d => d.Model).HasColumnName("model").HasMaxLength(24);
        diagnostic.Property(d => d.Opcode).HasColumnName("opcode");
        diagnostic.Property(d => d.ResultCode).HasColumnName("result_code");
        diagnostic.Property(d => d.ErrorType).HasColumnName("error_type").HasMaxLength(40);
        diagnostic.Property(d => d.UserId).HasColumnName("user_id");
        diagnostic.Property(d => d.SessionId).HasColumnName("session_id");
        diagnostic.Property(d => d.BrowserFamily).HasColumnName("browser_family").HasMaxLength(24);
        diagnostic.Property(d => d.BrowserMajorVersion).HasColumnName("browser_major_version");
        diagnostic.Property(d => d.OperatingSystem).HasColumnName("operating_system").HasMaxLength(24);
        diagnostic.Property(d => d.FrontendBuildId).HasColumnName("frontend_build_id").HasMaxLength(128);
        diagnostic.Property(d => d.BackendBuildId).HasColumnName("backend_build_id").HasMaxLength(128);
        diagnostic.HasOne<AccountUser>().WithMany().HasForeignKey(d => d.UserId).OnDelete(DeleteBehavior.Cascade);
        diagnostic.HasIndex(d => new { d.UserId, d.SessionId });
        diagnostic.HasIndex(d => d.ReceivedAtUtc);

        var bluetoothDebug = builder.Entity<ActivityBluetoothDebugBatch>();
        bluetoothDebug.ToTable("activity_bluetooth_debug_batches");
        bluetoothDebug.HasKey(d => new { d.UserId, d.ActivityId, d.Id });
        bluetoothDebug.HasOne<AccountUser>().WithMany().HasForeignKey(d => d.UserId).OnDelete(DeleteBehavior.Cascade);
        bluetoothDebug.Property(d => d.UserId).HasColumnName("user_id");
        bluetoothDebug.Property(d => d.ActivityId).HasColumnName("activity_id");
        bluetoothDebug.Property(d => d.Id).HasColumnName("id").ValueGeneratedNever();
        bluetoothDebug.Property(d => d.EventsJson).HasColumnName("events").HasColumnType("jsonb");
        bluetoothDebug.Property(d => d.ReceivedAtUtc).HasColumnName("received_at_utc");
        bluetoothDebug.Property(d => d.FrontendBuildId).HasColumnName("frontend_build_id").HasMaxLength(128);
        bluetoothDebug.Property(d => d.BackendBuildId).HasColumnName("backend_build_id").HasMaxLength(128);

        var activity = builder.Entity<ActivityEntry>();
        activity.ToTable("activities", table => table.HasCheckConstraint(
            "ck_activities_visibility", "visibility IN ('public', 'friends', 'private')"));
        activity.HasKey(a => new { a.UserId, a.Id });
        activity.HasOne<AccountUser>().WithMany().HasForeignKey(a => a.UserId).OnDelete(DeleteBehavior.Cascade);
        activity.Property(a => a.Id).HasColumnName("id");
        activity.Property(a => a.UserId).HasColumnName("user_id");
        activity.Property(a => a.Name).HasColumnName("name").HasMaxLength(160);
        activity.Property(a => a.Notes).HasColumnName("notes").HasMaxLength(8000);
        activity.Property(a => a.Rpe).HasColumnName("rpe");
        activity.Property(a => a.Revision).HasColumnName("revision").IsConcurrencyToken();
        activity.Property(a => a.UploadHash).HasColumnName("upload_hash").HasMaxLength(64);
        activity.Property(a => a.FtpAssessmentJson).HasColumnName("ftp_assessment").HasColumnType("jsonb");
        activity.Property(a => a.RecordingJson).HasColumnName("recording").HasColumnType("jsonb");
        activity.Property(a => a.FitFile).HasColumnName("fit_file").HasColumnType("bytea");
        activity.Property(a => a.StartedAtUtc).HasColumnName("started_at_utc");
        activity.Property(a => a.LocalStartDate).HasColumnName("local_start_date");
        activity.Property(a => a.CalendarMatchState).HasColumnName("calendar_match_state").HasMaxLength(16);
        activity.Property(a => a.EndedAtUtc).HasColumnName("ended_at_utc");
        activity.Property(a => a.SavedAtUtc).HasColumnName("saved_at_utc");
        activity.Property(a => a.ActiveSeconds).HasColumnName("active_seconds");
        activity.Property(a => a.Status).HasColumnName("status").HasMaxLength(16);
        activity.Property(a => a.SensorData).HasColumnName("sensor_data").HasMaxLength(32);
        activity.Property(a => a.Visibility).HasColumnName("visibility").HasMaxLength(7)
            .HasDefaultValue(ProfileRules.PrivateVisibility);
        activity.Property(a => a.Origin).HasColumnName("origin").HasMaxLength(16);
        activity.Property(a => a.TrainingStressScore).HasColumnName("training_stress_score");
        activity.Property(a => a.PowerCurveJson).HasColumnName("power_curve").HasColumnType("jsonb");
        activity.Property(a => a.MetricsVersion).HasColumnName("metrics_version");
        activity.HasIndex(a => new { a.UserId, a.EndedAtUtc });
        // Identical FIT content imports once per rider; the hash is the file's SHA-256.
        activity.HasIndex(a => new { a.UserId, a.UploadHash }).IsUnique().HasFilter("origin = 'fitImport'");
        activity.HasIndex(a => new { a.EndedAtUtc, a.UserId, a.Id }).IsDescending(true, false, false)
            .HasFilter("visibility IN ('public', 'friends')");
        var delivery = builder.Entity<ActivityDelivery>();
        delivery.ToTable("activity_deliveries");
        delivery.HasKey(d => new { d.UserId, d.ActivityId, d.Destination });
        delivery.HasOne<ActivityEntry>().WithMany().HasForeignKey(d => new { d.UserId, d.ActivityId })
            .OnDelete(DeleteBehavior.Cascade);
        delivery.Property(d => d.UserId).HasColumnName("user_id");
        delivery.Property(d => d.ActivityId).HasColumnName("activity_id");
        delivery.Property(d => d.Destination).HasColumnName("destination").HasMaxLength(32);
        delivery.Property(d => d.DestinationAccountId).HasColumnName("destination_account_id").HasMaxLength(128);
        delivery.Property(d => d.State).HasColumnName("state").HasConversion<string>().HasMaxLength(24);
        delivery.Property(d => d.FailureReason).HasColumnName("failure_reason").HasMaxLength(240);
        delivery.Property(d => d.DueAtUtc).HasColumnName("due_at_utc");
        delivery.Property(d => d.UploadId).HasColumnName("upload_id").HasMaxLength(128);
        delivery.Property(d => d.RemoteActivityId).HasColumnName("remote_activity_id").HasMaxLength(128);
        delivery.Property(d => d.ProviderIdsExpireAtUtc).HasColumnName("provider_ids_expire_at_utc");
        delivery.HasIndex(d => d.ProviderIdsExpireAtUtc);
        delivery.Property(d => d.Checks).HasColumnName("checks");
        delivery.HasIndex(d => new { d.State, d.DueAtUtc });

        var connection = builder.Entity<IntegrationConnection>();
        connection.ToTable("integration_connections");
        connection.HasKey(c => new { c.UserId, c.Destination });
        connection.HasOne<AccountUser>().WithMany().HasForeignKey(c => c.UserId).OnDelete(DeleteBehavior.Cascade);
        connection.HasIndex(c => new { c.Destination, c.AccountId }).IsUnique();
        connection.Property(c => c.UserId).HasColumnName("user_id");
        connection.Property(c => c.Destination).HasColumnName("destination").HasMaxLength(32);
        connection.Property(c => c.AccountId).HasColumnName("account_id").HasMaxLength(128);
        connection.Property(c => c.ProtectedAccessToken).HasColumnName("protected_access_token");
        connection.Property(c => c.ProtectedRefreshToken).HasColumnName("protected_refresh_token");
        connection.Property(c => c.ExpiresAtUtc).HasColumnName("expires_at_utc");
        connection.Property(c => c.ConnectedAtUtc).HasColumnName("connected_at_utc");

        // Identity uses its established table names; custom domain models can use snake_case.
        builder.Entity<AccountUser>().HasIndex(user => user.NormalizedEmail).IsUnique();
        var profile = builder.Entity<RiderProfile>();
        profile.ToTable("rider_profiles");
        profile.HasKey(p => p.UserId);
        profile.HasOne<AccountUser>().WithOne().HasForeignKey<RiderProfile>(p => p.UserId).OnDelete(DeleteBehavior.Cascade);
        profile.Property(p => p.UserId).HasColumnName("user_id");
        profile.Property(p => p.Revision).HasColumnName("revision").IsConcurrencyToken();
        profile.Property(p => p.OnboardingVersion).HasColumnName("onboarding_version");
        profile.Property(p => p.CompletedAtUtc).HasColumnName("completed_at_utc");
        profile.Property(p => p.UpdatedAtUtc).HasColumnName("updated_at_utc");
        profile.ComplexProperty(p => p.Values, values =>
        {
            values.Property(v => v.FirstName).HasColumnName("first_name").HasMaxLength(80);
            values.Property(v => v.LastName).HasColumnName("last_name").HasMaxLength(80);
            values.Property(v => v.DisplayName).HasColumnName("display_name").HasMaxLength(80);
            values.Property(v => v.Locale).HasColumnName("locale").HasMaxLength(80);
            values.Property(v => v.CountryCode).HasColumnName("country_code").HasMaxLength(2);
            values.Property(v => v.TimeZone).HasColumnName("time_zone").HasMaxLength(100);
            values.Property(v => v.UnitSystem).HasColumnName("unit_system").HasMaxLength(16);
            values.Property(v => v.WeightKg).HasColumnName("weight_kg");
            values.Property(v => v.HeightMeters).HasColumnName("height_meters");
            values.Property(v => v.Sex).HasColumnName("sex").HasMaxLength(6);
            values.Property(v => v.BirthYear).HasColumnName("birth_year");
            values.Property(v => v.FtpWatts).HasColumnName("ftp_watts");
            values.Property(v => v.FtpStatus).HasColumnName("ftp_status").HasMaxLength(16);
            values.Property(v => v.EquipmentIntent).HasColumnName("equipment_intent").HasMaxLength(16);
            values.Property(v => v.ThemeFamily).HasColumnName("theme_family").HasMaxLength(16);
            values.Property(v => v.ErgForTargets).HasColumnName("erg_for_targets");
            values.Property(v => v.BluetoothDebugEnabled).HasColumnName("bluetooth_debug_enabled");
            values.Property(v => v.AutoPause).HasColumnName("auto_pause");
            values.Property(v => v.ShowCheerAnimation).HasColumnName("show_cheer_animation");
            values.Property(v => v.IntervalChangeSounds).HasColumnName("interval_change_sounds");
            values.Property(v => v.WorkoutMessageSize).HasColumnName("workout_message_size").HasMaxLength(6);
            values.Property(v => v.WorkoutMetricSize).HasColumnName("workout_metric_size").HasMaxLength(6);
            values.Property(v => v.ErgOffsetSeconds).HasColumnName("erg_offset_seconds");
            values.Property(v => v.AccountVisibility).IsRequired().HasColumnName("account_visibility")
                .HasMaxLength(7).HasDefaultValue(ProfileRules.PublicVisibility);
            values.Property(v => v.ThemeAppearance).HasColumnName("theme_appearance").HasMaxLength(16);
        });
        var avatar = builder.Entity<ProfileAvatar>();
        avatar.ToTable("profile_avatars");
        avatar.HasKey(a => a.UserId);
        avatar.HasOne<RiderProfile>().WithOne().HasForeignKey<ProfileAvatar>(a => a.UserId)
            .OnDelete(DeleteBehavior.Cascade);
        avatar.Property(a => a.UserId).HasColumnName("user_id");
        avatar.Property(a => a.Version).HasColumnName("version").ValueGeneratedNever();
        avatar.Property(a => a.Image).HasColumnName("image");
        var friendRequest = builder.Entity<FriendRequest>();
        friendRequest.ToTable("friend_requests", table => table.HasCheckConstraint(
            "ck_friend_requests_ordered_pair", "first_user_id COLLATE \"C\" < second_user_id COLLATE \"C\""));
        friendRequest.HasKey(r => r.Id);
        friendRequest.Property(r => r.Id).HasColumnName("id").ValueGeneratedNever();
        friendRequest.Property(r => r.FirstUserId).HasColumnName("first_user_id");
        friendRequest.Property(r => r.SecondUserId).HasColumnName("second_user_id");
        friendRequest.Property(r => r.RequestedByFirst).HasColumnName("requested_by_first");
        friendRequest.Property(r => r.Accepted).HasColumnName("accepted");
        friendRequest.HasIndex(r => new { r.FirstUserId, r.SecondUserId }).IsUnique();
        friendRequest.HasIndex(r => r.SecondUserId);
        friendRequest.HasOne<RiderProfile>().WithMany().HasForeignKey(r => r.FirstUserId).OnDelete(DeleteBehavior.Cascade);
        friendRequest.HasOne<RiderProfile>().WithMany().HasForeignKey(r => r.SecondUserId).OnDelete(DeleteBehavior.Cascade);
        var measurement = builder.Entity<MeasurementChange>();
        measurement.ToTable("measurement_changes");
        measurement.HasKey(m => m.Id);
        measurement.HasOne<AccountUser>().WithMany().HasForeignKey(m => m.UserId).OnDelete(DeleteBehavior.Cascade);
        measurement.HasIndex(m => new { m.UserId, m.EffectiveAtUtc });
        measurement.Property(m => m.Id).HasColumnName("id");
        measurement.Property(m => m.UserId).HasColumnName("user_id");
        measurement.Property(m => m.EffectiveAtUtc).HasColumnName("effective_at_utc");
        measurement.Property(m => m.WeightKg).HasColumnName("weight_kg");
        measurement.Property(m => m.FtpWatts).HasColumnName("ftp_watts");
        measurement.Property(m => m.FtpActivityId).HasColumnName("ftp_activity_id");
        measurement.Property(m => m.FtpMethod).HasColumnName("ftp_method").HasMaxLength(32);
        measurement.Property(m => m.PreviousFtpWatts).HasColumnName("previous_ftp_watts");
        measurement.Property(m => m.FtpStatus).HasColumnName("ftp_status").HasMaxLength(16);
        var community = builder.Entity<SharedWorkout>();
        community.ToTable("shared_workouts");
        community.HasKey(w => w.Id);
        community.HasOne<LibraryEntry>().WithMany().HasForeignKey(w => w.OriginalId).OnDelete(DeleteBehavior.Cascade);
        community.Property(w => w.Id).HasColumnName("id");
        community.Property(w => w.PublicationId).HasColumnName("publication_id");
        community.Property(w => w.OriginalId).HasColumnName("original_id");
        community.Property(w => w.Name).HasColumnName("name").HasMaxLength(160);
        community.Property(w => w.NormalizedName).HasColumnName("normalized_name").HasMaxLength(640).UseCollation("C");
        community.Property(w => w.DefinitionJson).HasColumnName("definition").HasColumnType("jsonb");
        community.Property(w => w.DurationSeconds).HasColumnName("duration_seconds");
        community.Property(w => w.PublishedAtUtc).HasColumnName("published_at_utc");
        community.Property(w => w.UnpublishedAtUtc).HasColumnName("unpublished_at_utc");
        community.HasIndex(w => w.PublicationId).IsUnique()
            .HasFilter("unpublished_at_utc IS NULL AND hub_source IS NULL");
        community.HasIndex(w => w.OriginalId).IsUnique().HasFilter("unpublished_at_utc IS NULL");
        community.HasIndex(w => new { w.OriginalId, w.PublishedAtUtc });
        community.Property(w => w.HubSource).HasColumnName("hub_source").HasMaxLength(512);
        community.Property(w => w.HubVersion).HasColumnName("hub_version");
        community.Property(w => w.HubEntryJson).HasColumnName("hub_entry").HasColumnType("json");
        community.Property(w => w.Author).HasColumnName("author").HasMaxLength(160);
        community.Property(w => w.ContentHash).HasColumnName("content_hash").HasMaxLength(71);
        community.Property(w => w.Retracted).HasColumnName("retracted");
        community.Property(w => w.LastAttemptUtc).HasColumnName("last_attempt_at_utc");
        community.Property(w => w.Issue).HasColumnName("issue").HasMaxLength(256);
        community.HasIndex(w => new { w.HubSource, w.PublicationId }).IsUnique()
            .HasFilter("unpublished_at_utc IS NULL AND hub_source IS NOT NULL");
        community.HasIndex(w => new { w.HubSource, w.PublicationId, w.HubVersion }).IsUnique()
            .HasFilter("hub_source IS NOT NULL");

        var entry = builder.Entity<LibraryEntry>();
        entry.ToTable("library_entries");
        entry.HasKey(e => e.Id);
        entry.HasOne<AccountUser>().WithMany().HasForeignKey(e => e.UserId).OnDelete(DeleteBehavior.Cascade);
        entry.Property(e => e.Id).HasColumnName("id");
        entry.Property(e => e.UserId).HasColumnName("user_id");
        entry.Property(e => e.Kind).HasColumnName("kind").HasMaxLength(16);
        entry.Property(e => e.Name).HasColumnName("name").HasMaxLength(160);
        entry.Property(e => e.NormalizedName).HasColumnName("normalized_name").HasMaxLength(640).UseCollation("C");
        entry.Property(e => e.DefinitionJson).HasColumnName("definition").HasColumnType("jsonb");
        entry.Property(e => e.ImportFileHash).HasColumnName("import_file_hash").HasMaxLength(64).UseCollation("C");
        entry.Property(e => e.Revision).HasColumnName("revision").IsConcurrencyToken();
        entry.Property(e => e.DurationSeconds).HasColumnName("duration_seconds");
        entry.Property(e => e.TrainingFocus).HasColumnName("training_focus").HasMaxLength(16);
        entry.Property(e => e.IntensityFactor).HasColumnName("intensity_factor");
        entry.Property(e => e.CreatedAtUtc).HasColumnName("created_at_utc");
        entry.Property(e => e.UpdatedAtUtc).HasColumnName("updated_at_utc");
        entry.Property(e => e.DeletedAtUtc).HasColumnName("deleted_at_utc");
        entry.HasIndex(e => new { e.UserId, e.Kind, e.NormalizedName }).IsUnique()
            .HasFilter("deleted_at_utc IS NULL");
        entry.Property(e => e.CommunityRevisionId).HasColumnName("community_revision_id");
        entry.HasOne<SharedWorkout>().WithMany().HasForeignKey(e => e.CommunityRevisionId)
            .OnDelete(DeleteBehavior.SetNull);
        entry.HasIndex(e => new { e.UserId, e.CommunityRevisionId }).IsUnique()
            .HasFilter("deleted_at_utc IS NULL AND community_revision_id IS NOT NULL");
        entry.HasIndex(e => new { e.UserId, e.DeletedAtUtc });
        entry.HasIndex(e => new { e.UserId, e.ImportFileHash }).IsUnique()
            .HasFilter("import_file_hash IS NOT NULL");
    }
}
