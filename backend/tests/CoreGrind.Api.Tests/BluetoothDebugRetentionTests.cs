using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using CoreGrind.Api.Accounts;
using CoreGrind.Api.Activities;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Profiles;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class BluetoothDebugRetentionTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string Password = "Synthetic debug retention passphrase 42";
    private const string FrontendBuildId = "0.1.0-alpha.1-0123456789abcdef0123456789abcdef01234567";

    [Fact]
    public async Task Upload_at_the_account_cap_evicts_the_least_recent_other_ride()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var other = factory.CreateClient();
        var riderId = await Register(rider);
        var otherId = await Register(other);
        await EnableDebug(rider, riderId);

        var now = DateTimeOffset.UtcNow;
        var current = Guid.NewGuid();
        var oldest = Guid.NewGuid();
        var newer = Guid.NewGuid();
        var otherRide = Guid.NewGuid();
        const int oldestBatches = BluetoothDebugQuota.RideBatchLimit;
        // The current ride's own batches are the oldest, so eviction must skip it explicitly.
        const int newerBatches = BluetoothDebugQuota.AccountBatchLimit - oldestBatches - 1;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            db.ActivityBluetoothDebugBatches.Add(Batch(riderId, current, now.AddHours(-4)));
            db.ActivityBluetoothDebugBatches.AddRange(Enumerable.Range(0, oldestBatches)
                .Select(_ => Batch(riderId, oldest, now.AddHours(-3))));
            db.ActivityBluetoothDebugBatches.AddRange(Enumerable.Range(0, newerBatches)
                .Select(_ => Batch(riderId, newer, now.AddHours(-2))));
            db.ActivityBluetoothDebugBatches.AddRange(Enumerable.Range(0, 10)
                .Select(_ => Batch(otherId, otherRide, now.AddHours(-5))));
            await db.SaveChangesAsync();
        }

        using var accepted = await Upload(rider, current);
        Assert.Equal(HttpStatusCode.NoContent, accepted.StatusCode);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            var counts = await db.ActivityBluetoothDebugBatches.AsNoTracking()
                .Where(batch => batch.UserId == riderId)
                .GroupBy(batch => batch.ActivityId)
                .ToDictionaryAsync(group => group.Key, group => group.Count());
            Assert.False(counts.ContainsKey(oldest));
            Assert.Equal(newerBatches, counts[newer]);
            Assert.Equal(2, counts[current]);
            Assert.True(counts.Values.Sum() <= BluetoothDebugQuota.AccountBatchLimit);
            Assert.Equal(10, await db.ActivityBluetoothDebugBatches.CountAsync(batch => batch.UserId == otherId));
        }

        // Below the cap again, a further upload evicts nothing.
        using var belowCap = await Upload(rider, newer);
        Assert.Equal(HttpStatusCode.NoContent, belowCap.StatusCode);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            Assert.Equal(newerBatches + 1, await db.ActivityBluetoothDebugBatches
                .CountAsync(batch => batch.UserId == riderId && batch.ActivityId == newer));
            Assert.Equal(2, await db.ActivityBluetoothDebugBatches
                .CountAsync(batch => batch.UserId == riderId && batch.ActivityId == current));
        }
    }

    [Fact]
    public async Task Retention_removes_debug_traces_whose_activity_never_arrives_after_one_day()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var riderId = await Register(rider);
        var now = DateTimeOffset.UtcNow;
        var abandoned = Guid.NewGuid();
        var stillUploading = Guid.NewGuid();
        var saved = Guid.NewGuid();

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        db.Activities.Add(new ActivityEntry
        {
            Id = saved, UserId = riderId, Name = "Saved ride", RecordingJson = "{}",
            Status = "completed", StartedAtUtc = now.AddDays(-31), EndedAtUtc = now.AddDays(-30),
        });
        db.ActivityBluetoothDebugBatches.AddRange(
            Batch(riderId, abandoned, now.AddHours(-30)),
            Batch(riderId, abandoned, now.AddHours(-25)),
            // A ride whose latest batch is recent keeps its earlier batches too.
            Batch(riderId, stillUploading, now.AddHours(-30)),
            Batch(riderId, stillUploading, now.AddHours(-2)),
            Batch(riderId, saved, now.AddDays(-30)));
        await db.SaveChangesAsync();

        await AccountActivityRetention.PruneAsync(db, now, new AccountActivityRetentionOptions(), CancellationToken.None);

        var remaining = await db.ActivityBluetoothDebugBatches.AsNoTracking()
            .Where(batch => batch.UserId == riderId)
            .GroupBy(batch => batch.ActivityId)
            .ToDictionaryAsync(group => group.Key, group => group.Count());
        Assert.False(remaining.ContainsKey(abandoned));
        Assert.Equal(2, remaining[stillUploading]);
        Assert.Equal(1, remaining[saved]);
    }

    [Fact]
    public async Task Retention_trims_accounts_already_over_the_cap_without_an_upload()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var other = factory.CreateClient();
        var riderId = await Register(rider);
        var otherId = await Register(other);
        var now = DateTimeOffset.UtcNow;
        var oldest = Guid.NewGuid();
        var middle = Guid.NewGuid();
        var newest = Guid.NewGuid();
        var otherRide = Guid.NewGuid();

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        // Recent uploads, so orphan pruning leaves them and only the cap applies.
        db.ActivityBluetoothDebugBatches.AddRange(Enumerable.Range(0, BluetoothDebugQuota.RideBatchLimit)
            .Select(_ => Batch(riderId, oldest, now.AddHours(-3))));
        db.ActivityBluetoothDebugBatches.AddRange(Enumerable.Range(0, BluetoothDebugQuota.RideBatchLimit)
            .Select(_ => Batch(riderId, middle, now.AddHours(-2))));
        db.ActivityBluetoothDebugBatches.AddRange(Enumerable.Range(0, 10)
            .Select(_ => Batch(riderId, newest, now.AddHours(-1))));
        db.ActivityBluetoothDebugBatches.AddRange(Enumerable.Range(0, 10)
            .Select(_ => Batch(otherId, otherRide, now.AddHours(-4))));
        await db.SaveChangesAsync();

        await AccountActivityRetention.PruneAsync(db, now, new AccountActivityRetentionOptions(), CancellationToken.None);

        var remaining = await db.ActivityBluetoothDebugBatches.AsNoTracking()
            .Where(batch => batch.UserId == riderId)
            .GroupBy(batch => batch.ActivityId)
            .ToDictionaryAsync(group => group.Key, group => group.Count());
        Assert.False(remaining.ContainsKey(oldest));
        Assert.Equal(BluetoothDebugQuota.RideBatchLimit, remaining[middle]);
        Assert.Equal(10, remaining[newest]);
        Assert.True(remaining.Values.Sum() <= BluetoothDebugQuota.AccountBatchLimit);
        Assert.Equal(10, await db.ActivityBluetoothDebugBatches.CountAsync(batch => batch.UserId == otherId));
    }

    [Fact]
    public async Task Retention_skips_an_account_whose_lock_is_held_and_trims_the_others()
    {
        using var factory = database.CreateFactory();
        using var busyClient = factory.CreateClient();
        using var freeClient = factory.CreateClient();
        var busy = await Register(busyClient);
        var free = await Register(freeClient);
        var now = DateTimeOffset.UtcNow;

        await using var retentionScope = factory.Services.CreateAsyncScope();
        var db = retentionScope.ServiceProvider.GetRequiredService<AccountDbContext>();
        // Both accounts are over the cap and also hold an abandoned trace older than a day.
        var busyRides = SeedOverQuota(db, busy, now);
        var freeRides = SeedOverQuota(db, free, now);
        await db.SaveChangesAsync();
        var busyBefore = await RideCounts(db, busy);

        await using var uploadScope = factory.Services.CreateAsyncScope();
        var upload = uploadScope.ServiceProvider.GetRequiredService<AccountDbContext>();
        await using (var uploading = await upload.Database.BeginTransactionAsync())
        {
            // An upload in progress holds the busy account's lock for the whole retention run.
            await BluetoothDebugQuota.LockAsync(upload, busy, CancellationToken.None);

            // Not a sleep: the token only cancels a regression that waits for the lock, so the
            // blocked query is cancelled in PostgreSQL and the test fails instead of hanging.
            using var regressionGuard = new CancellationTokenSource(TimeSpan.FromSeconds(30));
            var skipped = await BluetoothDebugQuota.PruneAsync(db, now, regressionGuard.Token);

            Assert.Equal(1, skipped);
            Assert.Equal(busyBefore, await RideCounts(db, busy));
            var freeAfter = await RideCounts(db, free);
            Assert.False(freeAfter.ContainsKey(freeRides.Abandoned));
            Assert.False(freeAfter.ContainsKey(freeRides.Oldest));
            Assert.Equal(BluetoothDebugQuota.RideBatchLimit, freeAfter[freeRides.Middle]);
            Assert.Equal(10, freeAfter[freeRides.Newest]);
            await uploading.RollbackAsync();
        }

        // Once the lock is free, the next run handles the account it skipped.
        Assert.Equal(0, await BluetoothDebugQuota.PruneAsync(db, now, CancellationToken.None));
        var busyAfter = await RideCounts(db, busy);
        Assert.False(busyAfter.ContainsKey(busyRides.Abandoned));
        Assert.False(busyAfter.ContainsKey(busyRides.Oldest));
        Assert.Equal(BluetoothDebugQuota.RideBatchLimit, busyAfter[busyRides.Middle]);
        Assert.Equal(10, busyAfter[busyRides.Newest]);
    }

    private sealed record SeededRides(Guid Abandoned, Guid Oldest, Guid Middle, Guid Newest);

    private static SeededRides SeedOverQuota(AccountDbContext db, string owner, DateTimeOffset now)
    {
        var rides = new SeededRides(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        db.ActivityBluetoothDebugBatches.AddRange(
            Batch(owner, rides.Abandoned, now.AddHours(-30)), Batch(owner, rides.Abandoned, now.AddHours(-26)));
        db.ActivityBluetoothDebugBatches.AddRange(Enumerable.Range(0, BluetoothDebugQuota.RideBatchLimit)
            .Select(_ => Batch(owner, rides.Oldest, now.AddHours(-3))));
        db.ActivityBluetoothDebugBatches.AddRange(Enumerable.Range(0, BluetoothDebugQuota.RideBatchLimit)
            .Select(_ => Batch(owner, rides.Middle, now.AddHours(-2))));
        db.ActivityBluetoothDebugBatches.AddRange(Enumerable.Range(0, 10)
            .Select(_ => Batch(owner, rides.Newest, now.AddHours(-1))));
        return rides;
    }

    private static Task<Dictionary<Guid, int>> RideCounts(AccountDbContext db, string owner) =>
        db.ActivityBluetoothDebugBatches.AsNoTracking()
            .Where(batch => batch.UserId == owner)
            .GroupBy(batch => batch.ActivityId)
            .ToDictionaryAsync(group => group.Key, group => group.Count());

    private static async Task<HttpResponseMessage> Upload(HttpClient client, Guid activityId)
    {
        await SetCsrf(client);
        var batch = new
        {
            version = 1, id = Guid.NewGuid(), frontendBuildId = FrontendBuildId,
            events = new[]
            {
                new
                {
                    timestampUtc = DateTimeOffset.UtcNow, monotonicMilliseconds = 125,
                    capture = Guid.NewGuid(), kind = "ftms.controlPoint.write", device = 1,
                    packetHex = "056400", packetBytes = 3, fields = new { opcode = 5 },
                },
            },
        };
        return await client.PostAsJsonAsync($"/api/v1/activities/{activityId}/bluetooth-debug", batch);
    }

    private static async Task EnableDebug(HttpClient client, string userId)
    {
        var profile = new ProfileValues
        {
            FirstName = "Test", LastName = "Rider", CountryCode = "SE",
            FtpWatts = 200, FtpStatus = "estimated", BluetoothDebugEnabled = true,
        };
        using var saved = await EmailTests.Post(client, "profile", new SaveProfileRequest(0, true, profile));
        saved.EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Add("X-CoreGrind-Owner", userId);
    }

    private static async Task SetCsrf(HttpClient client)
    {
        var csrf = await client.GetFromJsonAsync<JsonElement>("/api/v1/account/csrf");
        client.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        client.DefaultRequestHeaders.Add("X-CSRF-TOKEN", csrf.GetProperty("token").GetString());
    }

    private static ActivityBluetoothDebugBatch Batch(string userId, Guid activityId, DateTimeOffset received) => new()
    {
        UserId = userId, ActivityId = activityId, Id = Guid.NewGuid(), EventsJson = """[{"kind":"erg.active"}]""",
        ReceivedAtUtc = received, FrontendBuildId = "build-a", BackendBuildId = "api-build",
    };

    private static async Task<string> Register(HttpClient client)
    {
        var email = $"{Guid.NewGuid():N}@example.invalid";
        using var created = await EmailTests.Post(client, "register",
            new { email, password = Password, confirmPassword = Password });
        created.EnsureSuccessStatusCode();
        return (await created.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
    }
}
