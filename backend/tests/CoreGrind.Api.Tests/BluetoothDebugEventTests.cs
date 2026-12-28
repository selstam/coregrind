using System.Text.Json;
using CoreGrind.Api.Activities;

namespace CoreGrind.Api.Tests;

public sealed class BluetoothDebugEventTests
{
    private static BluetoothDebugEvent Event(string kind, string? packetHex, object fields) => new(
        DateTimeOffset.UtcNow, 125, Guid.NewGuid(), kind, 1, packetHex, packetHex is null ? null : packetHex.Length / 2,
        JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(JsonSerializer.Serialize(fields)));

    [Theory]
    [InlineData("1100000000" + "2833", 0x11, "Set Indoor Bike Simulation Parameters")]
    [InlineData("040a", 0x04, "Set Target Resistance Level")]
    public void Accepts_the_erg_release_commands(string packetHex, int opcode, string commandName) =>
        Assert.True(Event("ftms.controlPoint.write", packetHex, new { opcode, commandName }).IsValid());

    [Theory]
    [InlineData("ftmsRejected")]
    [InlineData("ftmsAckTimeout")]
    public void Accepts_a_failed_erg_release(string kind) =>
        Assert.True(Event("ftms.release.failed", null, new { opcode = 0x11, kind }).IsValid());

    [Theory]
    [InlineData(0, true)]
    [InlineData(-2, true)]
    [InlineData(-3, false)]
    [InlineData(2, false)]
    public void Accepts_only_supported_erg_offsets(int ergOffsetSeconds, bool valid) =>
        Assert.Equal(valid, Event("erg.enableRequested", null, new { targetWatts = 150, ergOffsetSeconds }).IsValid());

    [Fact]
    public void Rejects_an_unknown_command_name() =>
        Assert.False(Event("ftms.controlPoint.write", "0400", new { opcode = 4, commandName = "Release" }).IsValid());
}
