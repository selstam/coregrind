using System.Globalization;

namespace CoreGrind.Core.Profiles;

public sealed record ProfileValues
{
    public string FirstName { get; init; } = "";
    public string LastName { get; init; } = "";
    public string DisplayName { get; init; } = "";
    public string Locale { get; init; } = "en";
    public string? CountryCode { get; init; }
    public string TimeZone { get; init; } = "UTC";
    public string UnitSystem { get; init; } = "metric";
    public double? WeightKg { get; init; }
    public double? HeightMeters { get; init; }
    /// <summary>Optional: "male", "female" or null when the rider has not said. Stored for later comparisons.</summary>
    public string? Sex { get; init; }
    /// <summary>Optional year of birth, used only to determine age.</summary>
    public int? BirthYear { get; init; }
    public double? FtpWatts { get; init; }
    public string FtpStatus { get; init; } = "unknown";
    public string EquipmentIntent { get; init; } = "later";
    public string ThemeFamily { get; init; } = "coregrind";
    public string ThemeAppearance { get; init; } = "dark";
    public bool? ErgForTargets { get; init; }
    public bool? AutoPause { get; init; }
    public bool? ShowCheerAnimation { get; init; }
    public bool? IntervalChangeSounds { get; init; }
    public string? WorkoutMessageSize { get; init; }
    /// <summary>Size of the live workout numbers: small (the original size), medium or large.</summary>
    public string? WorkoutMetricSize { get; init; }
    /// <summary>Seconds ERG changes are sent before the workout reaches them: 0, -1 or -2.</summary>
    public int? ErgOffsetSeconds { get; init; }
    public bool? BluetoothDebugEnabled { get; init; }
    public string? AccountVisibility { get; init; }
}

public sealed class RiderProfile
{
    public string UserId { get; set; } = "";
    public ProfileValues Values { get; set; } = new();
    public int Revision { get; set; }
    public int OnboardingVersion { get; set; } = ProfileRules.OnboardingVersion;
    public DateTimeOffset? CompletedAtUtc { get; set; }
    public DateTimeOffset UpdatedAtUtc { get; set; }
}

// Append-only current-value snapshots, including explicit clearing to unknown.
public sealed class MeasurementChange
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string UserId { get; set; } = "";
    public DateTimeOffset EffectiveAtUtc { get; set; }
    public double? WeightKg { get; set; }
    public double? FtpWatts { get; set; }
    public Guid? FtpActivityId { get; set; }
    public string? FtpMethod { get; set; }
    public double? PreviousFtpWatts { get; set; }
    public string FtpStatus { get; set; } = "unknown";
}

public static class ProfileRules
{
    public const int OnboardingVersion = 1;
    public const string PublicVisibility = "public";
    public const string FriendsVisibility = "friends";
    public const string PrivateVisibility = "private";
    public const string DefaultWorkoutMessageSize = "medium";
    public const string DefaultWorkoutMetricSize = "small";
    public const string Male = "male";
    public const string Female = "female";
    public const int EarliestBirthYear = 1900;

    public static bool IsSupportedSex(string? value) => value is Male or Female;

    public static bool IsValidBirthYear(int? value, int currentYear) =>
        value is null || (value >= EarliestBirthYear && value <= currentYear);

    public static bool IsSupportedWorkoutMessageSize(string? value) => value is "small" or "medium" or "large";

    public static bool IsSupportedWorkoutMetricSize(string? value) => value is "small" or "medium" or "large";

    public static bool IsSupportedErgOffset(int? value) => value is 0 or -1 or -2;

    public static bool IsSupportedVisibility(string? value) => value is PublicVisibility or FriendsVisibility or PrivateVisibility;

    public static string? Validate(ProfileValues values, double? savedFtpWatts, int? currentYear = null)
    {
        if (values.Sex is not null && !IsSupportedSex(values.Sex))
            return "Choose male, female or leave sex unset.";
        if (!IsValidBirthYear(values.BirthYear, currentYear ?? DateTimeOffset.UtcNow.Year))
            return $"Enter a birth year from {EarliestBirthYear} to this year, or leave it empty.";
        if (values.AccountVisibility is not null && !IsSupportedVisibility(values.AccountVisibility))
            return "Choose Public, Friends only or Private visibility.";
        if (values.WorkoutMessageSize is not null && !IsSupportedWorkoutMessageSize(values.WorkoutMessageSize))
            return "Choose a small, medium or large workout message size.";
        if (values.WorkoutMetricSize is not null && !IsSupportedWorkoutMetricSize(values.WorkoutMetricSize))
            return "Choose a small, medium or large workout number size.";
        if (values.ErgOffsetSeconds is not null && !IsSupportedErgOffset(values.ErgOffsetSeconds))
            return "Choose an ERG timing offset of 0, -1 or -2 seconds.";
        if (!IsValidName(values.FirstName) || !IsValidName(values.LastName))
            return "Enter your first and last names, each up to 80 characters without control characters.";
        if (values.DisplayName is null || values.DisplayName.Trim().Length > 80 ||
            values.DisplayName.Any(char.IsControl))
            return "Use a display name of at most 80 characters without control characters.";
        if (string.IsNullOrWhiteSpace(values.Locale) || values.Locale.Length > 80 ||
            values.Locale.Any(c => !char.IsAsciiLetterOrDigit(c) && c != '-'))
            return "Enter a valid language tag, such as en-GB or sv-SE.";
        try
        {
            if (string.IsNullOrEmpty(CultureInfo.GetCultureInfo(values.Locale).Name))
                return "Enter a valid language tag.";
        }
        catch (CultureNotFoundException) { return "Enter a valid language tag."; }
        if (string.IsNullOrWhiteSpace(values.CountryCode) ||
            !CountryOptions.Countries.Any(c => c.Code == values.CountryCode))
            return "Choose your country.";
        if (string.IsNullOrWhiteSpace(values.TimeZone) || values.TimeZone.Length > 100 ||
            (values.TimeZone != "UTC" && (!values.TimeZone.Contains('/') ||
                !TimeZoneInfo.TryConvertIanaIdToWindowsId(values.TimeZone, out _))))
            return "Select an IANA time zone, such as Europe/Stockholm, or UTC.";
        if (values.UnitSystem is not ("metric" or "imperial")) return "Choose metric or imperial units.";
        if (values.FtpWatts < 10 && values.FtpWatts != savedFtpWatts)
            return "FTP must be at least 10 W.";
        if (!ValidMeasurement(values.WeightKg, 1000) || !ValidMeasurement(values.HeightMeters, 3) ||
            !ValidMeasurement(values.FtpWatts, 3000))
            return "Measurements must be positive finite values: weight up to 1000 kg, height up to 3 m, FTP up to 3000 W.";
        if (values.FtpWatts is null || values.FtpStatus is not ("estimated" or "known"))
            return "Enter your FTP in watts and specify whether it is estimated or known.";
        if (values.EquipmentIntent is not ("later" or "none" or "sensors" or "trainer"))
            return "Choose a supported equipment preference.";
        if (values.ThemeFamily is not ("coregrind" or "alpine" or "industrial") ||
            values.ThemeAppearance is not ("system" or "light" or "dark"))
            return "Choose a supported built-in theme and appearance.";
        return null;
    }

    public static ProfileValues Normalize(ProfileValues values) => values with
    {
        FirstName = values.FirstName.Trim(),
        LastName = values.LastName.Trim(),
        DisplayName = values.DisplayName.Trim(),
        Locale = CultureInfo.GetCultureInfo(values.Locale).Name,
    };

    private static bool ValidMeasurement(double? value, double maximum) =>
        value is null || (double.IsFinite(value.Value) && value > 0 && value <= maximum);

    public static bool IsValidName(string? value) => !string.IsNullOrWhiteSpace(value) &&
        value.Length <= 80 && !value.Any(char.IsControl);
}
