using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using CoreGrind.Api.Accounts;
using CoreGrind.Core.Activities;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.Extensions.DependencyInjection;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class BluetoothDebugExportTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string Password = "Synthetic debug export passphrase 42";

    [Fact]
    public async Task Owner_and_admin_can_download_every_event_and_other_riders_cannot()
    {
        using var factory = database.CreateFactory();
        using var admin = factory.CreateClient();
        using var rider = factory.CreateClient();
        using var other = factory.CreateClient();
        await Register(admin, "debug-admin@example.invalid");
        var riderId = await Register(rider, "debug-rider@example.invalid");
        await Register(other, "debug-other@example.invalid");

        var ride = Guid.NewGuid();
        var deletedRide = Guid.NewGuid();
        var received = DateTimeOffset.UtcNow.AddHours(-1);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            db.Activities.Add(new ActivityEntry
            {
                Id = ride, UserId = riderId, Name = "Drivo free ride", RecordingJson = "{}",
                Status = "completed", StartedAtUtc = received.AddMinutes(-30), EndedAtUtc = received,
            });
            db.ActivityBluetoothDebugBatches.AddRange(
                Batch(riderId, ride, received.AddMinutes(1), """[{"kind":"erg.stopRequested"}]""", "build-b"),
                Batch(riderId, ride, received, """[{"kind":"erg.active"},{"kind":"ftms.controlPoint.write"}]""", "build-a"),
                Batch(riderId, deletedRide, received.AddMinutes(2), """[{"kind":"gatt.connect"}]""", "build-b"));
            await db.SaveChangesAsync();
        }

        var ownerPath = $"/api/v1/activities/{ride}/bluetooth-debug/download";
        using var download = await rider.GetAsync(ownerPath);
        download.EnsureSuccessStatusCode();
        Assert.Equal("application/json", download.Content.Headers.ContentType?.MediaType);
        Assert.Equal($"coregrind-bluetooth-debug-{ride}.json", download.Content.Headers.ContentDisposition?.FileNameStar
            ?? download.Content.Headers.ContentDisposition?.FileName?.Trim('"'));
        Assert.True(download.Headers.CacheControl?.NoStore);
        AssertExport(await download.Content.ReadFromJsonAsync<JsonElement>(), riderId, ride);

        using var stranger = await other.GetAsync(ownerPath);
        Assert.Equal(HttpStatusCode.NotFound, stranger.StatusCode);
        using var notAdmin = await rider.GetAsync($"/api/v1/account/users/{riderId}/bluetooth-debug");
        Assert.Equal(HttpStatusCode.Forbidden, notAdmin.StatusCode);
        using var notAdminDownload = await rider.GetAsync($"/api/v1/account/users/{riderId}/bluetooth-debug/{ride}");
        Assert.Equal(HttpStatusCode.Forbidden, notAdminDownload.StatusCode);

        var list = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/account/users/{riderId}/bluetooth-debug");
        var rides = list.GetProperty("rides").EnumerateArray().ToList();
        Assert.Equal(2, rides.Count);
        Assert.Equal(deletedRide, rides[0].GetProperty("activityId").GetGuid());
        Assert.Equal(JsonValueKind.Null, rides[0].GetProperty("name").ValueKind);
        Assert.Equal(ride, rides[1].GetProperty("activityId").GetGuid());
        Assert.Equal("Drivo free ride", rides[1].GetProperty("name").GetString());
        Assert.Equal(2, rides[1].GetProperty("batches").GetInt32());

        using var adminDownload = await admin.GetAsync($"/api/v1/account/users/{riderId}/bluetooth-debug/{ride}");
        adminDownload.EnsureSuccessStatusCode();
        AssertExport(await adminDownload.Content.ReadFromJsonAsync<JsonElement>(), riderId, ride);

        using var missing = await admin.GetAsync($"/api/v1/account/users/{riderId}/bluetooth-debug/{Guid.NewGuid()}");
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        using var missingUser = await admin.GetAsync("/api/v1/account/users/no-such-user/bluetooth-debug");
        Assert.Equal(HttpStatusCode.NotFound, missingUser.StatusCode);
    }

    private static void AssertExport(JsonElement export, string riderId, Guid ride)
    {
        Assert.Equal(1, export.GetProperty("version").GetInt32());
        Assert.Equal(riderId, export.GetProperty("userId").GetString());
        Assert.Equal(ride, export.GetProperty("activityId").GetGuid());
        Assert.Equal("Drivo free ride", export.GetProperty("activityName").GetString());
        Assert.Equal(new[] { "erg.active", "ftms.controlPoint.write", "erg.stopRequested" },
            export.GetProperty("events").EnumerateArray().Select(item => item.GetProperty("kind").GetString()));
        Assert.Equal(new[] { "build-a", "build-b" },
            export.GetProperty("builds").EnumerateArray().Select(item => item.GetProperty("frontendBuildId").GetString()));
    }

    private static ActivityBluetoothDebugBatch Batch(string userId, Guid activityId, DateTimeOffset received,
        string events, string build) => new()
    {
        UserId = userId, ActivityId = activityId, Id = Guid.NewGuid(), EventsJson = events,
        ReceivedAtUtc = received, FrontendBuildId = build, BackendBuildId = "api-build",
    };

    private static async Task<string> Register(HttpClient client, string email)
    {
        using var created = await EmailTests.Post(client, "register",
            new { email, password = Password, confirmPassword = Password });
        created.EnsureSuccessStatusCode();
        return (await created.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
    }
}
