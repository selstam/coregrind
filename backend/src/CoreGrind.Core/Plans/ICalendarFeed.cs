using System.Globalization;
using System.Text;

namespace CoreGrind.Core.Plans;

public sealed record ICalendarWorkout(Guid Id, DateOnly Date, string Name, double? DurationSeconds,
    double? EstimatedTss, double? IntensityFactor, string? Description, string? Focus,
    string? PlanName, int? PlanWeek, string Url, int Sequence);

/// <summary>Writes an RFC 5545 feed containing date-only, transparent workout events.</summary>
public static class ICalendarFeed
{
    public static string Write(IEnumerable<ICalendarWorkout> workouts, DateTimeOffset generatedAtUtc)
    {
        var lines = new List<string>
        {
            "BEGIN:VCALENDAR", "PRODID:-//CoreGrind//Training Calendar//EN", "VERSION:2.0",
            "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:CoreGrind Training",
        };
        foreach (var workout in workouts)
        {
            lines.Add("BEGIN:VEVENT");
            lines.Add($"UID:{workout.Id:D}@coregrind");
            lines.Add($"DTSTAMP:{Utc(generatedAtUtc)}");
            lines.Add($"SEQUENCE:{Math.Max(0, workout.Sequence).ToString(CultureInfo.InvariantCulture)}");
            lines.Add($"DTSTART;VALUE=DATE:{workout.Date.ToString("yyyyMMdd", CultureInfo.InvariantCulture)}");
            lines.Add($"DTEND;VALUE=DATE:{workout.Date.AddDays(1).ToString("yyyyMMdd", CultureInfo.InvariantCulture)}");
            lines.Add("TRANSP:TRANSPARENT");
            lines.Add($"SUMMARY:{Escape(Title(workout))}");
            var description = Description(workout);
            if (description.Length > 0) lines.Add($"DESCRIPTION:{Escape(description)}");
            lines.Add($"URL:{Escape(workout.Url)}");
            lines.Add("END:VEVENT");
        }
        lines.Add("END:VCALENDAR");
        return string.Join("\r\n", lines.SelectMany(Fold)) + "\r\n";
    }

    public static string Title(ICalendarWorkout workout)
    {
        var parts = new List<string> { workout.DurationSeconds is { } duration
            ? $"{workout.Name} ({Math.Round(duration / 60, MidpointRounding.AwayFromZero).ToString(CultureInfo.InvariantCulture)} min)"
            : workout.Name };
        if (workout.EstimatedTss is { } tss) parts.Add($"TSS {Math.Round(tss, MidpointRounding.AwayFromZero).ToString(CultureInfo.InvariantCulture)}");
        if (workout.IntensityFactor is { } intensity) parts.Add($"IF {intensity.ToString("0.00", CultureInfo.InvariantCulture)}");
        return string.Join(" · ", parts);
    }

    public static string Escape(string value) => new string(value.Where(character =>
            character == '\t' || character == '\r' || character == '\n' || !char.IsControl(character)).ToArray())
        .Replace("\\", "\\\\", StringComparison.Ordinal)
        .Replace(";", "\\;", StringComparison.Ordinal).Replace(",", "\\,", StringComparison.Ordinal)
        .Replace("\r\n", "\\n", StringComparison.Ordinal).Replace("\r", "\\n", StringComparison.Ordinal)
        .Replace("\n", "\\n", StringComparison.Ordinal);

    private static IEnumerable<string> Fold(string line)
    {
        var current = new StringBuilder();
        var bytes = 0;
        foreach (var rune in line.EnumerateRunes())
        {
            var size = rune.Utf8SequenceLength;
            if (bytes + size > 75)
            {
                yield return current.ToString();
                current.Clear().Append(' ');
                bytes = 1;
            }
            current.Append(rune.ToString());
            bytes += size;
        }
        yield return current.ToString();
    }

    private static string Description(ICalendarWorkout item)
    {
        var lines = new List<string> { item.Name };
        if (!string.IsNullOrWhiteSpace(item.Description)) lines.Add(item.Description.Trim());
        if (item.DurationSeconds is { } duration) lines.Add($"Planned duration: {Math.Round(duration / 60, MidpointRounding.AwayFromZero).ToString(CultureInfo.InvariantCulture)} min");
        if (item.EstimatedTss is { } tss) lines.Add($"Estimated TSS: {Math.Round(tss, MidpointRounding.AwayFromZero).ToString(CultureInfo.InvariantCulture)}");
        if (item.IntensityFactor is { } intensity) lines.Add($"IF: {intensity.ToString("0.00", CultureInfo.InvariantCulture)}");
        if (!string.IsNullOrWhiteSpace(item.Focus)) lines.Add($"Training focus: {FocusLabel(item.Focus)}");
        if (item.PlanName is not null) lines.Add($"Training plan: {item.PlanName}{(item.PlanWeek is { } week ? $" (week {week})" : "")}");
        lines.Add($"Workout in CoreGrind: {item.Url}");
        return string.Join("\n", lines);
    }

    private static string FocusLabel(string focus) => focus switch
    {
        "endurance" => "Endurance", "tempo" => "Tempo", "sweetSpot" => "Sweet spot",
        "threshold" => "Threshold", "vo2max" => "VO₂ max", "anaerobic" => "Anaerobic",
        "sprint" => "Sprint", "mixed" => "Mixed", "recovery" => "Recovery", "assessment" => "Assessment",
        _ => char.ToUpperInvariant(focus[0]) + focus[1..],
    };

    private static string Utc(DateTimeOffset value) => value.UtcDateTime.ToString("yyyyMMdd'T'HHmmss'Z'", CultureInfo.InvariantCulture);
}
