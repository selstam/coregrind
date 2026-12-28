namespace CoreGrind.Core.Plans;

public static class CalendarAttendance
{
    /// <summary>
    /// A calendar entry is missed when it is still scheduled, has no linked ride and its date is before the
    /// rider's local today. Its status stays "scheduled", so the rider can still move or replace it, and a
    /// ride imported later for that day still completes it.
    /// </summary>
    public static bool IsMissed(string status, Guid? activityId, DateOnly scheduledDate, DateOnly today) =>
        status == "scheduled" && activityId is null && scheduledDate < today;
}
