using System.Text.RegularExpressions;

namespace CoreGrind.Core.Activities;

/// <summary>A device model, its category and how many distinct sensors of that model were recorded.</summary>
public sealed record DeviceModelCount(string Model, string Category, int Count);

/// <summary>A sensor source as stored in a recorded activity's telemetry.</summary>
public sealed record RecordedDeviceSource(string Id, string Name, string Kind, IReadOnlyCollection<string> Metrics);

/// <summary>
/// Turns recorded sensor sources into device counts for instance metrics. The Bluetooth name is sent as recorded
/// (only whitespace is tidied); it may include a unit serial such as "KICKR BIKE 1A2B", which the Hub can normalize
/// when analyzing. Sensors are counted by their recorded source ID. The category is derived from the recorded metrics
/// because recordings do not store the Bluetooth profile.
/// </summary>
public static partial class DeviceInventory
{
    public const int MaximumModelLength = 64;
    public const int MaximumModels = 200;

    public const string Trainer = "trainer";
    public const string PowerMeter = "power-meter";
    public const string SpeedCadence = "speed-cadence";
    public const string HeartRate = "heart-rate";
    public const string Other = "other";

    public static IReadOnlyList<DeviceModelCount> Count(IEnumerable<RecordedDeviceSource> sources) =>
        sources.Where(source => source.Kind == "physical" && !string.IsNullOrWhiteSpace(source.Id))
            .Select(source => (source.Id, Model: Model(source.Name), Category: Category(source.Metrics)))
            .Where(source => source.Model is not null)
            .GroupBy(source => (Model: source.Model!, source.Category))
            .Select(group => new DeviceModelCount(group.Key.Model, group.Key.Category,
                group.Select(source => source.Id).Distinct(StringComparer.Ordinal).Count()))
            .OrderBy(device => device.Category, StringComparer.Ordinal)
            .ThenBy(device => device.Model, StringComparer.OrdinalIgnoreCase)
            .Take(MaximumModels)
            .ToList();

    /// <summary>The recorded device name on one line, or null when it is empty.</summary>
    public static string? Model(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return null;
        var text = Whitespace().Replace(new string(name.Select(c => char.IsControl(c) ? ' ' : c).ToArray()), " ").Trim();
        if (text.Length > MaximumModelLength) text = text[..MaximumModelLength].TrimEnd();
        return text.Length == 0 ? null : text;
    }

    /// <summary>Trainers report power and speed (FTMS); power meters report power without speed.</summary>
    public static string Category(IReadOnlyCollection<string> metrics)
    {
        var power = metrics.Contains("powerWatts");
        var speed = metrics.Contains("speedMetersPerSecond");
        if (power && speed) return Trainer;
        if (power) return PowerMeter;
        if (speed || metrics.Contains("cadenceRpm")) return SpeedCadence;
        if (metrics.Contains("heartRateBpm")) return HeartRate;
        return Other;
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();
}
