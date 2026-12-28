using System.Globalization;
using System.Text;
using CoreGrind.Core.Plans;

namespace CoreGrind.Core.Tests;

public sealed class ICalendarFeedTests
{
    [Fact]
    public void Writes_escaped_folded_unicode_all_day_transparent_events_with_stable_identity()
    {
        var id = Guid.Parse("e4b45c4f-cbe1-4f69-96f2-e0f06b473d93");
        var workout = new ICalendarWorkout(id, new DateOnly(2028, 2, 29), "Threshold, café; 你好 🚴",
            3599, 65.5, 0.815, "First line\nlong description with emoji 🚴 and comma, semicolon; slash\\", "Threshold",
            "Winter plan", 3, "https://coregrind.example/calendar?entry=" + id,
            7);
        var feed = ICalendarFeed.Write([workout], DateTimeOffset.UnixEpoch);
        var unfolded = feed.Replace("\r\n ", "", StringComparison.Ordinal);

        Assert.Contains("UID:" + id + "@coregrind\r\n", feed);
        Assert.Contains("SEQUENCE:7\r\n", feed);
        Assert.Contains("Workout in CoreGrind: https://coregrind.example/calendar?entry=" + id, unfolded);
        Assert.Contains("Training focus: Threshold", unfolded);
        Assert.Contains("DTSTART;VALUE=DATE:20280229\r\nDTEND;VALUE=DATE:20280301", feed);
        Assert.Contains("TRANSP:TRANSPARENT", feed);
        Assert.Contains("SUMMARY:Threshold\\, café\\; 你好 🚴 (60 min) · TSS 66 · IF 0.82", feed);
        Assert.Contains("First line\\nlong description with emoji 🚴 and comma\\, semicolon\\; slash\\\\", unfolded);
        Assert.All(feed.Split("\r\n", StringSplitOptions.RemoveEmptyEntries), line =>
            Assert.InRange(Encoding.UTF8.GetByteCount(line), 1, 75));
        Assert.Equal(feed, ICalendarFeed.Write([workout], DateTimeOffset.UnixEpoch));
    }

    [Fact]
    public void Omits_unavailable_metrics_and_rounding_is_invariant_in_comma_decimal_culture()
    {
        var previous = CultureInfo.CurrentCulture;
        try
        {
            CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo("sv-SE");
            var title = ICalendarFeed.Title(new(Guid.NewGuid(), new DateOnly(2027, 1, 1), "Recovery", 1800,
                null, null, null, null, null, null, "https://example.test", 1));
            Assert.Equal("Recovery (30 min)", title);
        }
        finally { CultureInfo.CurrentCulture = previous; }
    }

    [Fact]
    public void Maps_stored_focus_values_and_removes_forbidden_controls_from_description()
    {
        var item = new ICalendarWorkout(Guid.NewGuid(), new DateOnly(2027, 1, 4), "VO₂ ride", 1800,
            null, null, "safe\u0001 text", "sweetSpot", null, null,
            "https://example.test/calendar", 2);
        var feed = ICalendarFeed.Write([item], DateTimeOffset.UnixEpoch);
        var unfolded = feed.Replace("\r\n ", "", StringComparison.Ordinal);
        Assert.Contains("Training focus: Sweet spot", unfolded);
        Assert.Equal("safe text", ICalendarFeed.Escape("safe\u0001 text"));
    }

    [Theory]
    [InlineData(2027, 12, 31, 20280101)]
    [InlineData(2028, 2, 29, 20280301)]
    [InlineData(2028, 3, 31, 20280401)]
    public void All_day_end_is_the_following_date(int year, int month, int day, int expectedEnd)
    {
        var date = new DateOnly(year, month, day);
        var item = new ICalendarWorkout(Guid.NewGuid(), date, "Ride", 60, null, null,
            null, null, null, null, "https://example.test", 1);
        Assert.Contains($"DTEND;VALUE=DATE:{expectedEnd}", ICalendarFeed.Write([item], DateTimeOffset.UnixEpoch));
    }
}
