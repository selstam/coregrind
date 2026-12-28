using CoreGrind.Core.Profiles;

namespace CoreGrind.Core.Activities;

public sealed class ActivityEntry
{
    public Guid Id { get; set; }
    public string UserId { get; set; } = "";
    public string Name { get; set; } = "";
    public string Notes { get; set; } = "";
    public int? Rpe { get; set; }
    public long Revision { get; set; } = 1;
    public string UploadHash { get; set; } = "";
    public string? FtpAssessmentJson { get; set; }
    public string RecordingJson { get; set; } = "";
    public byte[] FitFile { get; set; } = [];
    public DateTimeOffset StartedAtUtc { get; set; }
    public DateOnly? LocalStartDate { get; set; }
    public string? CalendarMatchState { get; set; }
    public DateTimeOffset EndedAtUtc { get; set; }
    public DateTimeOffset SavedAtUtc { get; set; }
    public double ActiveSeconds { get; set; }
    public string Status { get; set; } = "";
    public string SensorData { get; set; } = "";
    public string Visibility { get; set; } = ProfileRules.PrivateVisibility;
    public string Origin { get; set; } = ActivityOrigins.Recorded;
    public double? TrainingStressScore { get; set; }
    public string? PowerCurveJson { get; set; }
    public int MetricsVersion { get; set; }
}
