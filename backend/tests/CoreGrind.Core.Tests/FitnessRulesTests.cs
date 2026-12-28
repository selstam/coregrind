using CoreGrind.Core.Activities;
using CoreGrind.Core.Fitness;
using CoreGrind.Core.Plans;

namespace CoreGrind.Core.Tests;

public class FitnessRulesTests
{
    private static readonly DateTimeOffset Noon = new(2026, 12, 13, 12, 0, 0, TimeSpan.Zero);
    private static readonly DateOnly Today = new(2026, 12, 14);

    [Theory]
    [InlineData("scheduled", false, -1, true)]
    [InlineData("scheduled", false, 0, false)]
    [InlineData("scheduled", true, -1, false)]
    [InlineData("skipped", false, -1, false)]
    [InlineData("completed", true, -1, false)]
    public void A_session_is_missed_only_when_its_date_passed_without_a_ride(string status, bool linked, int offset, bool missed)
    {
        Assert.Equal(missed, CalendarAttendance.IsMissed(status, linked ? Guid.NewGuid() : null, Today.AddDays(offset), Today));
    }

    [Fact]
    public void Rides_overlap_significantly_when_they_share_half_the_shorter_ride()
    {
        Assert.True(ActivityOverlap.IsSignificant(Noon, Noon.AddHours(3), Noon.AddMinutes(10), Noon.AddMinutes(70)));
        Assert.True(ActivityOverlap.IsSignificant(Noon, Noon.AddHours(1), Noon.AddMinutes(30), Noon.AddMinutes(90)));
        Assert.False(ActivityOverlap.IsSignificant(Noon, Noon.AddHours(1), Noon.AddMinutes(45), Noon.AddMinutes(105)));
        Assert.False(ActivityOverlap.IsSignificant(Noon, Noon.AddHours(1), Noon.AddHours(1), Noon.AddHours(2)));
    }

    [Fact]
    public void Ftp_in_effect_follows_the_measurement_history()
    {
        FtpChange[] history =
        [
            new(Noon.AddDays(-30), 200, null),
            new(Noon.AddDays(-5), 215, 200),
        ];

        Assert.Equal(200d, EffectiveMeasurement.FtpAt(history, Noon.AddDays(-10), 230));
        Assert.Equal(215d, EffectiveMeasurement.FtpAt(history, Noon, 230));
        Assert.Null(EffectiveMeasurement.FtpAt(history, Noon.AddDays(-40), 230));
        Assert.Equal(180d, EffectiveMeasurement.FtpAt([new(Noon, 215, 180)], Noon.AddDays(-1), 230));
        Assert.Equal(230d, EffectiveMeasurement.FtpAt([], Noon, 230));
        Assert.Null(EffectiveMeasurement.FtpAt([], Noon, null));
    }

    [Fact]
    public void Weight_in_effect_uses_the_latest_earlier_value_or_the_current_one()
    {
        WeightChange[] history = [new(Noon.AddDays(-20), 88), new(Noon.AddDays(-2), 87)];

        Assert.Equal(88d, EffectiveMeasurement.WeightAt(history, Noon.AddDays(-10), 86));
        Assert.Equal(86d, EffectiveMeasurement.WeightAt(history, Noon.AddDays(-30), 86));
    }
}
