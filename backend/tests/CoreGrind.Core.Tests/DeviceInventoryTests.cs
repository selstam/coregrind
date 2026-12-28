using CoreGrind.Core.Activities;

namespace CoreGrind.Core.Tests;

public sealed class DeviceInventoryTests
{
    [Theory]
    [InlineData("KICKR BIKE 1A2B", "KICKR BIKE 1A2B")]
    [InlineData(" HRM-Pro:123456 ", "HRM-Pro:123456")]
    [InlineData("Garmin  HRM-Dual\t12345", "Garmin HRM-Dual 12345")]
    [InlineData("  ", null)]
    public void Model_keeps_the_recorded_name_on_one_line(string name, string? expected) =>
        Assert.Equal(expected, DeviceInventory.Model(name));

    [Theory]
    [InlineData(new[] { "speedMetersPerSecond", "powerWatts", "cadenceRpm" }, DeviceInventory.Trainer)]
    [InlineData(new[] { "powerWatts", "cadenceRpm" }, DeviceInventory.PowerMeter)]
    [InlineData(new[] { "cadenceRpm" }, DeviceInventory.SpeedCadence)]
    [InlineData(new[] { "speedMetersPerSecond" }, DeviceInventory.SpeedCadence)]
    [InlineData(new[] { "heartRateBpm" }, DeviceInventory.HeartRate)]
    [InlineData(new string[0], DeviceInventory.Other)]
    public void Category_follows_the_recorded_metrics(string[] metrics, string expected) =>
        Assert.Equal(expected, DeviceInventory.Category(metrics));

    [Fact]
    public void Count_groups_sensors_by_name_and_ignores_virtual_sources()
    {
        string[] trainer = ["speedMetersPerSecond", "powerWatts", "cadenceRpm"];
        string[] heart = ["heartRateBpm"];
        var devices = DeviceInventory.Count([
            new("ble-heart-rate-a", "KICKR BIKE 1A2B", "physical", trainer),
            new("ble-heart-rate-a", "KICKR BIKE 1A2B", "physical", trainer),
            new("ble-heart-rate-b", "KICKR BIKE 1A2B", "physical", trainer),
            new("ble-heart-rate-d", "KICKR BIKE 9F9F", "physical", trainer),
            new("ble-heart-rate-c", "TICKR 5C3F", "physical", heart),
            new("virtual-power", "Simulated trainer", "virtual", trainer),
        ]);

        Assert.Equal(new[]
        {
            new DeviceModelCount("TICKR 5C3F", DeviceInventory.HeartRate, 1),
            new DeviceModelCount("KICKR BIKE 1A2B", DeviceInventory.Trainer, 2),
            new DeviceModelCount("KICKR BIKE 9F9F", DeviceInventory.Trainer, 1),
        }, devices);
    }
}
