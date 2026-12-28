using System.Text.Json.Serialization;
using CoreGrind.Core.Workouts;

namespace CoreGrind.Api.Social;

// Accept PowerSource from older rider tabs during rollout. It is ignored in Social.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record RideUpdate(DateTimeOffset StartedAtUtc, long Sequence, string State,
    double ElapsedSeconds, double? PowerWatts, double? TargetWatts, RideInterval? Interval,
    RidePlan? Plan, string? PowerSource = null, double? CadenceRpm = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record RideInterval(int Index, int Count, double RemainingSeconds, string? Name = null,
    RideTarget? PowerTarget = null, RideTarget? CadenceTarget = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record RideTarget(string Unit, double? Minimum, double? Maximum)
{
    internal bool IsValid(double limit) =>
        Minimum is >= 0 && Maximum is >= 0 && Minimum <= Maximum && Maximum <= limit;
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record RidePlan(string? WorkoutName, TargetSegment[]? Segments)
{
    internal bool IsValid()
    {
        if (WorkoutName is null) return Segments is null;
        if (string.IsNullOrWhiteSpace(WorkoutName) || WorkoutName.Length > 160 ||
            Segments is not { Length: > 0 and <= WorkoutRules.MaximumOccurrences }) return false;

        var offset = 0;
        foreach (var segment in Segments)
        {
            if (segment is null || segment.EndSeconds <= offset || segment.EndSeconds > WorkoutRules.MaximumSeconds ||
                !LiveRideStore.ValidTargetWatts(segment.StartWatts) || !LiveRideStore.ValidTargetWatts(segment.EndWatts) ||
                segment.StartWatts.HasValue != segment.EndWatts.HasValue ||
                (segment.Zone is not null && (segment.Zone is < 1 or > 7 || segment.StartWatts is null))) return false;
            offset = segment.EndSeconds;
        }
        return true;
    }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record TargetSegment(int EndSeconds, double? StartWatts, double? EndWatts, int? Zone = null);
public sealed record LiveRideRow(Guid Id, string RiderName, string? WorkoutName, string State, double ElapsedSeconds,
    Guid? AvatarVersion);
public sealed record LiveRideList(long Revision, LiveRideRow[] Rides);
public sealed record LivePowerPoint(long Sequence, double ElapsedSeconds, double? PowerWatts, bool BreakBefore);
public sealed record LiveRideFrame(long Sequence, string State, double ElapsedSeconds, double? PowerWatts,
    double? TargetWatts, RideInterval? Interval, DateTimeOffset UpdatedAtUtc, LivePowerPoint? Point,
    double? CadenceRpm);
public sealed record LiveRideSnapshot(LiveRideRow? Ride, LiveRideFrame? Latest, TargetSegment[]? Segments,
    LivePowerPoint[] Trace, bool Ended, int CheerCount = 0, bool CanCheer = false, int CooldownMilliseconds = 0);
public sealed record LiveRideBatch(Guid Id, LiveRideFrame[] Frames, bool Ended, int CheerCount = 0);
public sealed record RideCheerUpdate(Guid Id, int Total);
public sealed record RideCheerCooldown(Guid Id, int CooldownMilliseconds);
public sealed record RideCheerResult(string Status, int? Total = null, int CooldownMilliseconds = 0);
