using System.Globalization;

namespace CoreGrind.Core.Profiles;

public sealed record CountryOption(string Code, string Name);

public static class CountryOptions
{
    // The chosen country records where the rider comes from, independently of locale.
    public static IReadOnlyList<CountryOption> Countries { get; } = Build();

    private static IReadOnlyList<CountryOption> Build()
    {
        var entries = new List<RegionInfo>();
        foreach (var culture in CultureInfo.GetCultures(CultureTypes.SpecificCultures))
        {
            try
            {
                var region = new RegionInfo(culture.Name);
                if (region.TwoLetterISORegionName.Length == 2)
                    entries.Add(region);
            }
            catch (ArgumentException) { /* Skip cultures without an individual region. */ }
        }
        return entries.GroupBy(e => e.TwoLetterISORegionName, StringComparer.Ordinal)
            .Select(group => new CountryOption(group.Key, group.First().EnglishName))
            .OrderBy(c => c.Name, StringComparer.OrdinalIgnoreCase).ToArray();
    }
}
