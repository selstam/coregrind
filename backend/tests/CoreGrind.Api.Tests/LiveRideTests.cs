using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text;
using CoreGrind.Api.Accounts;
using CoreGrind.Api.Social;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Profiles;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace CoreGrind.Api.Tests;

public sealed class LiveRideStoreTests
{
    [Fact]
    public void Pause_timeout_resume_and_finish_preserve_the_session_and_explicit_gaps()
    {
        var clock = new AccountClock();
        var store = new LiveRideStore(clock);
        var id = Guid.NewGuid();
        var avatarVersion = Guid.NewGuid();
        var first = new RideUpdate(clock.GetUtcNow(), 1, "running", 0, 140, 180,
            new(1, 1, 60), new("Steady", [new(60, 180, 180, Zone: 3)]));

        Assert.Equal(400, store.Publish(id, "rider", "Test Rider",
            first with { Plan = new("Steady", [new(60, 180, 180, Zone: 8)]) }));
        Assert.Equal(204, store.Publish(id, "rider", "Test Rider", first, avatarVersion));
        Assert.Equal(avatarVersion, Assert.Single(store.List().Rides).AvatarVersion);
        clock.Advance(TimeSpan.FromSeconds(2));
        var paused = first with
        {
            Sequence = 2, State = "paused", ElapsedSeconds = 2, PowerWatts = null, Interval = new(1, 1, 58), Plan = null
        };
        Assert.Equal(204, store.Publish(id, "rider", "", paused));
        Assert.Equal("paused", Assert.Single(store.List().Rides).State);
        Assert.Equal("rider", store.ListedAvatarOwner(id, avatarVersion));
        Assert.Equal(2, store.Watch(id)!.Latest!.ElapsedSeconds);
        Assert.Single(store.Watch(id)!.Trace);
        Assert.Equal(204, store.Publish(id, "rider", "", first));
        Assert.Equal(403, store.Publish(id, "another-account", "", paused with { Sequence = 90 }));

        clock.Advance(TimeSpan.FromSeconds(29));
        Assert.Single(store.List().Rides);
        clock.Advance(TimeSpan.FromSeconds(1));
        Assert.Empty(store.List().Rides);
        Assert.Null(store.ListedAvatarOwner(id, avatarVersion));
        Assert.Equal("Test Rider", store.Watch(id)!.Ride!.RiderName);

        var resumed = paused with
        {
            Sequence = 3, State = "running", ElapsedSeconds = 33, Interval = new(1, 1, 27), PowerWatts = 201
        };
        Assert.Equal(204, store.Publish(id, "rider", "", resumed));
        Assert.Equal(id, Assert.Single(store.List().Rides).Id);
        Assert.Equal(201, store.Watch(id)!.Trace[1].PowerWatts);
        Assert.True(store.Watch(id)!.Trace[1].BreakBefore);
        Assert.Equal(new TargetSegment(60, 180, 180, Zone: 3), Assert.Single(store.Watch(id)!.Segments!));

        Assert.Equal(204, store.Publish(id, "rider", "", resumed with { Sequence = 4, State = "finished" }));
        Assert.Empty(store.List().Rides);
        Assert.True(store.Watch(id)!.Ended);
        Assert.Equal(204, store.Publish(id, "rider", "", resumed with { Sequence = 5, Plan = first.Plan }));
        Assert.Empty(store.List().Rides);
        Assert.True(Assert.Single(store.Drain().Batches).Batch.Ended);
    }

    [Fact]
    public void Watcher_count_is_owned_by_the_rider_and_counts_each_other_account_once()
    {
        var clock = new AccountClock();
        var store = new LiveRideStore(clock);
        var id = Guid.NewGuid();
        var otherId = Guid.NewGuid();
        var update = new RideUpdate(clock.GetUtcNow(), 1, "running", 0, null, null, null, new(null, null));
        Assert.Equal(204, store.Publish(id, "rider", "Test", update));
        Assert.Equal(204, store.Publish(otherId, "other-rider", "Test", update));
        Assert.Equal(0, store.WatcherCount(id, "rider"));
        Assert.Null(store.WatcherCount(id, "viewer"));

        store.AddWatcher(id, "rider-tab", "rider");
        store.AddWatcher(id, "closed-tab", "disconnected", new CancellationToken(true));
        store.AddWatcher(id, "first-tab", "viewer");
        store.AddWatcher(id, "second-tab", "viewer");
        store.AddWatcher(id, "third-tab", "second-viewer");
        Assert.Equal(2, store.WatcherCount(id, "rider"));
        store.RemoveWatcher(id, "first-tab");
        Assert.Equal(2, store.WatcherCount(id, "rider"));
        store.RemoveWatcher(id, "second-tab");
        store.AddWatcher(otherId, "second-tab", "viewer");
        Assert.Equal(1, store.WatcherCount(id, "rider"));
        Assert.Equal(1, store.WatcherCount(otherId, "other-rider"));

        Assert.Equal(204, store.Publish(id, "rider", "", update with { Sequence = 2, State = "paused", Plan = null }));
        Assert.Equal(1, store.WatcherCount(id, "rider"));
        Assert.Equal(204, store.Publish(id, "rider", "", update with { Sequence = 3, State = "finished", Plan = null }));
        Assert.Null(store.WatcherCount(id, "rider"));
    }

    [Fact]
    public void Older_rider_updates_keep_watts_without_exposing_a_sensor_source()
    {
        var clock = new AccountClock();
        var store = new LiveRideStore(clock);
        var id = Guid.NewGuid();
        var first = new RideUpdate(clock.GetUtcNow(), 1, "running", 0, 130, null, null, new(null, null), "virtual");
        Assert.Equal(204, store.Publish(id, "rider", "Test", first));
        var virtualSnapshot = store.Watch(id)!;
        Assert.Equal(130, virtualSnapshot.Latest!.PowerWatts);
        Assert.Equal(130, Assert.Single(virtualSnapshot.Trace).PowerWatts);
        Assert.DoesNotContain("powerSource", JsonSerializer.Serialize(virtualSnapshot, JsonSerializerOptions.Web));

        clock.Advance(TimeSpan.FromSeconds(2));
        Assert.Equal(204, store.Publish(id, "rider", "", first with
        {
            Sequence = 2, ElapsedSeconds = 2, PowerWatts = 0, PowerSource = "physical", Plan = null
        }));
        var snapshot = store.Watch(id)!;
        Assert.Equal(0, snapshot.Latest!.PowerWatts);
        Assert.False(snapshot.Trace[1].BreakBefore);
        var batch = Assert.Single(store.Drain().Batches).Batch;
        Assert.Equal(0, batch.Frames[1].Point!.PowerWatts);
        Assert.DoesNotContain("powerSource", JsonSerializer.Serialize(batch, JsonSerializerOptions.Web));
    }

    [Fact]
    public void Cadence_and_current_interval_targets_survive_pause_and_update_on_transition()
    {
        var clock = new AccountClock();
        var store = new LiveRideStore(clock);
        var id = Guid.NewGuid();
        var firstInterval = new RideInterval(1, 2, 20, "Tempo", new("watts", 120, 160), new("rpm", 82, 94));
        var first = new RideUpdate(clock.GetUtcNow(), 1, "running", 0, null, 140,
            firstInterval, new("Intervals", [new(20, 140, 140), new(40, null, null)]), CadenceRpm: 89);

        Assert.Equal(400, store.Publish(id, "rider", "Test", first with { CadenceRpm = 301 }));
        Assert.Equal(400, store.Publish(id, "rider", "Test", first with
        {
            Interval = firstInterval with { PowerTarget = new("watts", 160, 120) }
        }));
        Assert.Equal(400, store.Publish(id, "rider", "Test", first with
        {
            Interval = firstInterval with { CadenceTarget = new("ftp", 0.8, 0.8) }
        }));
        Assert.Equal(204, store.Publish(id, "rider", "Test", first));
        var paused = first with { Sequence = 2, State = "paused", CadenceRpm = 0, Plan = null };
        Assert.Equal(204, store.Publish(id, "rider", "Test", paused));
        var latest = store.Watch(id)!.Latest!;
        Assert.Equal("paused", latest.State);
        Assert.Equal(0, latest.CadenceRpm);
        Assert.Equal(firstInterval, latest.Interval);
        var next = first with
        {
            Sequence = 3, ElapsedSeconds = 20, CadenceRpm = null, TargetWatts = null, Plan = null,
            Interval = new(2, 2, 20, "Recovery", new("ftp", 0.55, 0.55))
        };
        Assert.Equal(204, store.Publish(id, "rider", "Test", next));
        latest = Assert.Single(store.Drain().Batches).Batch.Frames[^1];
        Assert.Equal(next.Interval, latest.Interval);
        Assert.Null(latest.CadenceRpm);
        Assert.Equal(20, latest.ElapsedSeconds);
    }

    [Fact]
    public void Free_rides_keep_null_and_measured_zero_distinct_and_require_registration()
    {
        var clock = new AccountClock();
        var store = new LiveRideStore(clock);
        var id = Guid.NewGuid();
        var first = new RideUpdate(clock.GetUtcNow(), 1, "running", 0, null, null, null, null);
        Assert.Equal(404, store.Publish(id, "rider", "Test", first));
        Assert.Equal(400, store.Publish(id, "rider", "Test", first with { Plan = new(null, null), TargetWatts = 42 }));
        Assert.Equal(204, store.Publish(id, "rider", "Test", first with { Plan = new(null, null) }));
        Assert.Equal(204, store.Publish(id, "rider", "", first with { Sequence = 2, ElapsedSeconds = 2, PowerWatts = 0 }));
        var snapshot = store.Watch(id)!;
        Assert.Null(snapshot.Segments);
        Assert.Null(snapshot.Trace[0].PowerWatts);
        Assert.Equal(0, snapshot.Trace[1].PowerWatts);
        Assert.True(snapshot.Trace[1].BreakBefore);
    }

    [Fact]
    public void List_and_frame_deliveries_include_only_the_current_ride_audience()
    {
        var clock = new AccountClock();
        var store = new LiveRideStore(clock);
        var publicId = Guid.NewGuid();
        var restrictedId = Guid.NewGuid();
        var update = new RideUpdate(clock.GetUtcNow(), 1, "running", 0, 100, null, null, new(null, null));
        store.Subscribe("friend-tab", "friend");
        store.Subscribe("friend-phone", "friend");
        store.Subscribe("outsider-tab", "outsider");
        store.Subscribe("owner-tab", "rider");
        Assert.Equal(204, store.Publish(publicId, "public-rider", "Public rider", update));
        Assert.Equal(204, store.Publish(restrictedId, "rider", "Restricted rider", update, friends: ["friend"]));

        var lists = store.Drain().Lists;
        var remote = Assert.Single(lists, list => list.Connections.Contains("outsider-tab"));
        Assert.Equal(publicId, Assert.Single(remote.List.Rides).Id);
        Assert.Contains(restrictedId, Assert.Single(lists, list => list.Connections.Contains("friend-tab")).List.Rides.Select(ride => ride.Id));
        Assert.Contains(restrictedId, Assert.Single(lists, list => list.Connections.Contains("owner-tab")).List.Rides.Select(ride => ride.Id));
        Assert.Null(store.Watch(restrictedId, "outsider"));
        Assert.NotNull(store.Watch(publicId, "outsider"));
        store.AddWatcher(restrictedId, "friend-tab", "friend");
        store.AddWatcher(restrictedId, "friend-phone", "friend");
        store.AddWatcher(restrictedId, "outsider-tab", "outsider");
        store.AddWatcher(restrictedId, "owner-tab", "rider");
        Assert.Equal(1, store.WatcherCount(restrictedId, "rider"));
        Assert.Equal(204, store.Publish(restrictedId, "rider", "", update with { Sequence = 2, ElapsedSeconds = 1, Plan = null }));
        var firstDelivery = Assert.Single(store.Drain().Batches);
        Assert.Equal(new[] { "friend-phone", "friend-tab", "owner-tab" }, firstDelivery.Connections.Order());

        var withdrawn = Assert.Single(store.ChangeFriendship("friend", "rider", false));
        Assert.Equal(restrictedId, withdrawn.Id);
        Assert.Equal(new[] { "friend-phone", "friend-tab" }, withdrawn.Connections.Order());
        Assert.Null(store.CheerableRide(restrictedId, "friend-tab", "friend"));
        Assert.Equal(0, store.WatcherCount(restrictedId, "rider"));
        Assert.Equal(204, store.Publish(restrictedId, "rider", "", update with { Sequence = 3, ElapsedSeconds = 2, Plan = null }));
        var (updatedLists, batches) = store.Drain();
        Assert.Equal(publicId, Assert.Single(Assert.Single(updatedLists, list => list.Connections.Contains("friend-tab")).List.Rides).Id);
        Assert.Equal("owner-tab", Assert.Single(Assert.Single(batches).Connections));

        Assert.Empty(store.ChangeFriendship("rider", "friend", true));
        Assert.Contains(restrictedId, Assert.Single(store.Drain().Lists, list => list.Connections.Contains("friend-tab")).List.Rides.Select(ride => ride.Id));
        store.AddWatcher(restrictedId, "friend-tab", "friend");
        Assert.Equal(204, store.Publish(restrictedId, "rider", "", update with { Sequence = 4, State = "finished", ElapsedSeconds = 2, Plan = null }));
        var terminal = Assert.Single(store.Drain().Batches);
        Assert.True(terminal.Batch.Ended);
        Assert.Equal(new[] { "friend-tab", "owner-tab" }, terminal.Connections.Order());
        Assert.Empty(store.WatchConnections(restrictedId));
    }
}

[Trait("Category", "Postgres")]
public sealed class LiveRideAuthorizationTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    [Fact]
    public async Task Switching_accounts_on_the_phone_keeps_the_laptop_ride_live()
    {
        using var factory = database.CreateFactory();
        using var laptop = factory.CreateClient();
        using var phone = factory.CreateClient();
        const string password = "Synthetic Social account 42";
        var email = $"{Guid.NewGuid():N}@example.invalid";
        using var registration = await EmailTests.Post(laptop, "register", new RegistrationRequest(email, password, password));
        registration.EnsureSuccessStatusCode();
        var owner = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        using var phoneLogin = await EmailTests.Post(phone, "login", new Credentials(email, password));
        phoneLogin.EnsureSuccessStatusCode();
        laptop.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
        laptop.DefaultRequestHeaders.Add("X-CSRF-TOKEN", await Token(laptop));
        var ride = Guid.NewGuid();
        var path = $"/api/v1/social/rides/{ride}";
        var first = new RideUpdate(DateTimeOffset.UtcNow, 1, "running", 0, 100, null, null, new(null, null));
        using var started = await laptop.PostAsJsonAsync(path, first);
        started.EnsureSuccessStatusCode();

        using var signedOut = await EmailTests.Post(phone, "logout", new { });
        Assert.Equal(HttpStatusCode.NoContent, signedOut.StatusCode);
        var viewer = await Register(phone);
        Assert.NotEqual(owner, viewer);
        var store = factory.Services.GetRequiredService<LiveRideStore>();
        Assert.Equal(ride, Assert.Single(store.List(viewer).Rides).Id);
        store.AddWatcher(ride, "phone", viewer);
        using var heartbeat = await laptop.PostAsJsonAsync(path, first with
        {
            Sequence = 2, Plan = null, ElapsedSeconds = 2, PowerWatts = 140
        });
        heartbeat.EnsureSuccessStatusCode();
        Assert.Equal("1", Assert.Single(heartbeat.Headers.GetValues("X-CoreGrind-Watcher-Count")));
        Assert.Equal(140, store.Watch(ride, viewer)!.Latest!.PowerWatts);
    }

    [Fact]
    public async Task Friends_only_profile_controls_live_registration_and_current_friendship()
    {
        const string profilePath = "/api/v1/account/profile";
        const string requests = "/api/v1/account/social/requests";
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var viewer = factory.CreateClient();
        var owner = await Register(rider);
        var friend = await Register(viewer);
        foreach (var (client, accountId) in new[] { (rider, owner), (viewer, friend) })
        {
            client.DefaultRequestHeaders.Add("X-CSRF-TOKEN", await Token(client));
            client.DefaultRequestHeaders.Add("X-CoreGrind-Owner", accountId);
            using var profile = await client.PostAsJsonAsync(profilePath, new SaveProfileRequest(0, true, new()
            {
                FirstName = "Test", LastName = "Rider", CountryCode = "SE", FtpWatts = 200, FtpStatus = "known",
                AccountVisibility = accountId == owner ? "friends" : "public",
            }));
            profile.EnsureSuccessStatusCode();
        }
        var savedDefault = await rider.GetFromJsonAsync<JsonElement>("/api/v1/activities/default-visibility");
        Assert.Equal("friends", savedDefault.GetProperty("visibility").GetString());
        var avatarVersion = Guid.NewGuid();
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        db.ProfileAvatars.Add(new ProfileAvatar { UserId = owner, Version = avatarVersion, Image = [1, 2, 3] });
        await db.SaveChangesAsync();

        using var sent = await rider.PostAsync($"{requests}/{friend}", null);
        sent.EnsureSuccessStatusCode();
        var store = factory.Services.GetRequiredService<LiveRideStore>();
        var id = Guid.NewGuid();
        var path = $"/api/v1/social/rides/{id}";
        var avatar = $"{path}/avatar/{avatarVersion}";
        var running = new RideUpdate(DateTimeOffset.UtcNow, 1, "running", 0, 100, null, null, new(null, null));
        using var registration = await rider.PostAsJsonAsync(path, running);
        registration.EnsureSuccessStatusCode();
        Assert.Empty(store.List(friend).Rides);
        Assert.Null(store.Watch(id, friend));
        using var hiddenImage = await viewer.GetAsync(avatar);
        Assert.Equal(HttpStatusCode.NotFound, hiddenImage.StatusCode);

        var list = await viewer.GetFromJsonAsync<JsonElement>("/api/v1/account/social/friends");
        var requestId = Assert.Single(list.GetProperty("incoming").EnumerateArray()).GetProperty("requestId").GetGuid();
        using var accept = await viewer.PostAsync($"{requests}/{requestId}/accept", null);
        accept.EnsureSuccessStatusCode();
        Assert.Equal(id, Assert.Single(store.List(friend).Rides).Id);
        Assert.True(store.Watch(id, friend)!.CanCheer);
        using var image = await viewer.GetAsync(avatar);
        Assert.Equal(HttpStatusCode.OK, image.StatusCode);
        store.AddWatcher(id, "friend-tab", friend);
        var cheers = factory.Services.GetRequiredService<RideCheers>();
        Assert.Equal("accepted", (await cheers.Send(db, id, Guid.NewGuid(), "friend-tab", friend, default)).Status);

        using var removed = await viewer.DeleteAsync($"/api/v1/account/social/friends/{requestId}");
        removed.EnsureSuccessStatusCode();
        using var heartbeat = await rider.PostAsJsonAsync(path, running with { Sequence = 2, Plan = null, ElapsedSeconds = 1 });
        heartbeat.EnsureSuccessStatusCode();
        Assert.Equal("0", Assert.Single(heartbeat.Headers.GetValues("X-CoreGrind-Watcher-Count")));
        Assert.Empty(store.List(friend).Rides);
        Assert.Null(store.Watch(id, friend));
        Assert.Equal("unavailable", (await cheers.Send(db, id, Guid.NewGuid(), "friend-tab", friend, default)).Status);
        using var revokedImage = await viewer.GetAsync(avatar);
        Assert.Equal(HttpStatusCode.NotFound, revokedImage.StatusCode);
    }

    [Fact]
    public async Task Cheers_are_atomic_across_tabs_and_persist_for_offline_activity_sync()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var viewer = factory.CreateClient();
        using var secondViewer = factory.CreateClient();
        var owner = await Register(rider);
        var first = await Register(viewer);
        var second = await Register(secondViewer);
        var clock = new AccountClock();
        var store = new LiveRideStore(clock);
        var cheers = new RideCheers(store, clock);
        var id = Guid.NewGuid();
        var start = clock.GetUtcNow();
        var running = new RideUpdate(start, 1, "running", 0, null, null, null, new(null, null));
        Assert.Equal(204, store.Publish(id, owner, "Test", running));
        store.AddWatcher(id, "one", first);
        store.AddWatcher(id, "another-tab", first);
        store.AddWatcher(id, "two", second);
        store.AddWatcher(id, "self", owner);

        Task<RideCheerResult> Send(string connection, string account, Guid request) => WithDb(db =>
            cheers.Send(db, id, request, connection, account, default));
        async Task<T> WithDb<T>(Func<AccountDbContext, Task<T>> action)
        {
            await using var scope = factory.Services.CreateAsyncScope();
            return await action(scope.ServiceProvider.GetRequiredService<AccountDbContext>());
        }

        var requestId = Guid.NewGuid();
        Assert.Equal("unavailable", (await Send("unsubscribed", first, requestId)).Status);
        Assert.Equal("unavailable", (await Send("self", owner, requestId)).Status);
        var results = await Task.WhenAll(
            Send("one", first, requestId),
            Send("another-tab", first, requestId),
            Send("two", second, Guid.NewGuid()));
        Assert.Equal(new[] { 1, 2 }, results.Where(x => x.Status == "accepted").Select(x => x.Total!.Value).Order());
        Assert.Single(results, x => x.Status == "duplicate");
        Assert.Equal(new RideCheerResult("cooldown", 2, 5000), await Send("one", first, Guid.NewGuid()));

        store.RemoveWatcher(id, "one");
        store.AddWatcher(id, "reconnected", first);
        Assert.Equal(2, store.Watch(id, first)!.CheerCount);
        Assert.Equal(5000, await WithDb(db => cheers.Remaining(db, id, "reconnected", first, default)));
        clock.Advance(TimeSpan.FromSeconds(5));
        Assert.Equal(204, store.Publish(id, owner, "Test", running with { Sequence = 2, State = "paused", Plan = null }));
        Assert.Equal(new RideCheerResult("duplicate", 2), await Send("reconnected", first, requestId));
        Assert.Equal(new RideCheerResult("accepted", 3, 5000), await Send("reconnected", first, Guid.NewGuid()));
        clock.Advance(TimeSpan.FromSeconds(8));
        Assert.Equal("unavailable", (await Send("two", second, Guid.NewGuid())).Status);
        Assert.Equal(3, store.RiderCheerCount(id, owner));

        // A fresh API process restores the durable count on registration.
        var restartedStore = new LiveRideStore(clock);
        var restartedCheers = new RideCheers(restartedStore, clock);
        Assert.Equal(204, await WithDb(db => restartedCheers.Publish(db, id, owner, "Test",
            running with { Sequence = 3 }, null, default)));
        Assert.Equal(3, restartedStore.Watch(id)!.CheerCount);
        // The rider finished offline, so activity sync seals the ride without a finish publication.
        // It uses persisted cheers and ignores the uploaded tally.
        var fixture = ActivityFitTests.Recording(false);
        var end = start.AddSeconds(15);
        var recording = fixture with
        {
            Id = id, OwnerId = owner, Name = "Free ride", CheerCount = 999, Telemetry = null, VirtualDistance = null,
            Snapshot = fixture.Snapshot with
            {
                Id = id, OwnerId = owner, Workout = null, ActiveSeconds = 15, PreparedAtUtc = start,
                StartedAtUtc = start, EndedAtUtc = end, UpdatedAtUtc = end,
                Events = [new("start", 0, start), new("complete", 15, end)]
            }
        };
        rider.DefaultRequestHeaders.Add("X-CSRF-TOKEN", await Token(rider));
        rider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
        var activity = $"/api/v1/activities/{id:D}";
        foreach (var upload in new[] { recording, recording with { CheerCount = null } })
        {
            using var content = new StringContent(ActivityRules.Write(upload), Encoding.UTF8, "application/json");
            using var synced = await rider.PostAsync($"{activity}/sync", content);
            Assert.Equal(HttpStatusCode.OK, synced.StatusCode);
        }
        var saved = await rider.GetFromJsonAsync<JsonElement>(activity);
        Assert.Equal(3, saved.GetProperty("record").GetProperty("cheerCount").GetInt32());
        Assert.Equal(204, await WithDb(db => restartedCheers.Publish(db, id, owner, "Test",
            running with { Sequence = 4 }, null, default)));
        Assert.True(restartedStore.Watch(id)!.Ended);
        Assert.Equal("unavailable", (await WithDb(db => restartedCheers.Send(db, id, Guid.NewGuid(), "two", second, default))).Status);
    }

    [Fact]
    public async Task Active_ride_avatar_is_available_to_signed_in_viewers_for_its_current_version()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var viewer = factory.CreateClient();
        using var anonymous = factory.CreateClient();
        var owner = await Register(rider);
        var watcher = await Register(viewer);
        rider.DefaultRequestHeaders.Add("X-CSRF-TOKEN", await Token(rider));
        rider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
        viewer.DefaultRequestHeaders.Add("X-CSRF-TOKEN", await Token(viewer));
        viewer.DefaultRequestHeaders.Add("X-CoreGrind-Owner", watcher);
        var values = new ProfileValues { FirstName = "Test", LastName = "Rider", CountryCode = "SE", FtpWatts = 200, FtpStatus = "known" };
        using var profile = await rider.PostAsJsonAsync("/api/v1/account/profile", new SaveProfileRequest(0, true, values));
        profile.EnsureSuccessStatusCode();
        Assert.Equal("public", (await profile.Content.ReadFromJsonAsync<ProfileResponse>())!.Values.AccountVisibility);

        var version = await UploadAvatar();
        var id = Guid.NewGuid();
        var otherId = Guid.NewGuid();
        var ride = $"/api/v1/social/rides/{id:D}";
        var avatar = $"{ride}/avatar/{version:D}";
        var update = new RideUpdate(DateTimeOffset.UtcNow, 1, "running", 0, null, null, null, new(null, null));
        using var beforeStart = await viewer.GetAsync(avatar);
        Assert.Equal(HttpStatusCode.NotFound, beforeStart.StatusCode);
        using var published = await rider.PostAsJsonAsync(ride, update);
        Assert.Equal(HttpStatusCode.NoContent, published.StatusCode);
        Assert.Equal("0", Assert.Single(published.Headers.GetValues("X-CoreGrind-Watcher-Count")));
        using var noAvatarRide = await viewer.PostAsJsonAsync($"/api/v1/social/rides/{otherId:D}", update);
        Assert.Equal(HttpStatusCode.NoContent, noAvatarRide.StatusCode);
        var store = factory.Services.GetRequiredService<LiveRideStore>();
        Assert.Equal(version, Assert.Single(store.List().Rides, row => row.Id == id).AvatarVersion);
        Assert.Null(Assert.Single(store.List().Rides, row => row.Id == otherId).AvatarVersion);

        using var unauthorized = await anonymous.GetAsync(avatar);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthorized.StatusCode);
        using var wrongRide = await viewer.GetAsync($"/api/v1/social/rides/{otherId:D}/avatar/{version:D}");
        Assert.Equal(HttpStatusCode.NotFound, wrongRide.StatusCode);
        using var image = await viewer.GetAsync(avatar);
        Assert.Equal(HttpStatusCode.OK, image.StatusCode);
        Assert.Equal("image/png", image.Content.Headers.ContentType?.MediaType);
        Assert.True(image.Headers.CacheControl?.NoStore);
        Assert.Equal(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }, (await image.Content.ReadAsByteArrayAsync())[..8]);

        store.AddWatcher(id, "watcher", watcher);
        var publicChannel = store.WatchChannel(id);
        using var visibility = await rider.PostAsJsonAsync("/api/v1/account/profile",
            new SaveProfileRequest(1, false, values with { AccountVisibility = "private" }));
        visibility.EnsureSuccessStatusCode();
        Assert.DoesNotContain(store.List().Rides, row => row.Id == id);
        Assert.Null(store.Watch(id, watcher));
        Assert.Null(store.CheerableRide(id, "watcher", watcher));
        Assert.Null(store.WatchChannel(id));
        Assert.DoesNotContain(store.Drain().Batches, batch => batch.Batch.Id == id);
        using var hiddenAvatar = await viewer.GetAsync(avatar);
        Assert.Equal(HttpStatusCode.NotFound, hiddenAvatar.StatusCode);
        using var oldClient = await rider.PostAsJsonAsync("/api/v1/account/profile", new SaveProfileRequest(2, false, values));
        oldClient.EnsureSuccessStatusCode();
        Assert.Equal("private", (await oldClient.Content.ReadFromJsonAsync<ProfileResponse>())!.Values.AccountVisibility);
        using var invalidVisibility = await rider.PostAsJsonAsync("/api/v1/account/profile",
            new SaveProfileRequest(3, false, values with { AccountVisibility = "everyone" }));
        Assert.Equal(HttpStatusCode.BadRequest, invalidVisibility.StatusCode);
        using var hiddenHeartbeat = await rider.PostAsJsonAsync(ride, update with { Sequence = 2, Plan = null });
        Assert.Equal(HttpStatusCode.NoContent, hiddenHeartbeat.StatusCode);
        Assert.False(hiddenHeartbeat.Headers.Contains("X-CoreGrind-Watcher-Count"));
        var privateId = Guid.NewGuid();
        using var hiddenRegistration = await rider.PostAsJsonAsync($"/api/v1/social/rides/{privateId:D}", update);
        Assert.Equal(HttpStatusCode.NoContent, hiddenRegistration.StatusCode);
        Assert.Null(store.Watch(privateId, watcher));
        Assert.Null(store.Watch(id, watcher));
        using var publicAgain = await rider.PostAsJsonAsync("/api/v1/account/profile",
            new SaveProfileRequest(3, false, values with { AccountVisibility = "public" }));
        publicAgain.EnsureSuccessStatusCode();
        using var registerAgain = await rider.PostAsJsonAsync(ride, update with { Sequence = 3, ElapsedSeconds = 12 });
        registerAgain.EnsureSuccessStatusCode();
        Assert.NotEqual(publicChannel, store.WatchChannel(id));
        Assert.Equal(0, store.WatcherCount(id, owner));
        Assert.Equal(12, Assert.Single(store.Watch(id, watcher)!.Trace).ElapsedSeconds);

        var replacement = await UploadAvatar();
        using var superseded = await viewer.GetAsync(avatar);
        Assert.Equal(HttpStatusCode.NotFound, superseded.StatusCode);
        var nextRide = $"/api/v1/social/rides/{Guid.NewGuid():D}";
        using var nextPublished = await rider.PostAsJsonAsync(nextRide, update);
        Assert.Equal(HttpStatusCode.NoContent, nextPublished.StatusCode);
        var currentAvatar = $"{nextRide}/avatar/{replacement:D}";
        using var current = await viewer.GetAsync(currentAvatar);
        Assert.Equal(HttpStatusCode.OK, current.StatusCode);
        using var finished = await rider.PostAsJsonAsync(nextRide, update with { Sequence = 2, State = "finished", Plan = null });
        Assert.Equal(HttpStatusCode.NoContent, finished.StatusCode);
        using var afterFinish = await viewer.GetAsync(currentAvatar);
        Assert.Equal(HttpStatusCode.NotFound, afterFinish.StatusCode);

        async Task<Guid> UploadAvatar()
        {
            using var pixels = new ByteArrayContent(new byte[256 * 256 * 4]);
            pixels.Headers.ContentType = new("application/octet-stream");
            using var upload = await rider.PostAsync("/api/v1/account/profile/avatar", pixels);
            upload.EnsureSuccessStatusCode();
            var metadata = await upload.Content.ReadFromJsonAsync<JsonElement>();
            return Guid.Parse(metadata.GetProperty("avatarUrl").GetString()!.Split('/')[^1]);
        }
    }

    [Fact]
    public async Task Negotiation_and_publishing_require_sign_in_and_only_the_rider_can_update()
    {
        using var factory = database.CreateFactory();
        using var anonymous = factory.CreateClient();
        using var rider = factory.CreateClient();
        using var viewer = factory.CreateClient();
        var id = Guid.NewGuid();
        var url = $"/api/v1/social/rides/{id}";
        const string negotiate = "/api/v1/social/live/negotiate?negotiateVersion=1";
        var update = new RideUpdate(DateTimeOffset.UtcNow, 1, "running", 0, null, null, null, new(null, null));
        using var anonymousHub = await anonymous.PostAsync(negotiate, null);
        using var anonymousPublish = await anonymous.PostAsJsonAsync(url, update);
        Assert.Equal(HttpStatusCode.Unauthorized, anonymousHub.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, anonymousPublish.StatusCode);
        var owner = await Register(rider);
        var watcher = await Register(viewer);
        using var viewerHub = await viewer.PostAsync(negotiate, null);
        Assert.Equal(HttpStatusCode.OK, viewerHub.StatusCode);
        using var crossOrigin = new HttpRequestMessage(HttpMethod.Post, negotiate);
        crossOrigin.Headers.Add("Origin", "https://other.example.invalid");
        using var crossOriginHub = await viewer.SendAsync(crossOrigin);
        Assert.Equal(HttpStatusCode.Forbidden, crossOriginHub.StatusCode);

        using var missingCsrf = await Publish(rider, owner, null, update);
        Assert.Equal(HttpStatusCode.BadRequest, missingCsrf.StatusCode);
        using var sent = await Publish(rider, owner, await Token(rider), update);
        Assert.Equal(HttpStatusCode.NoContent, sent.StatusCode);
        var viewerCsrf = await Token(viewer);
        using var foreign = await Publish(viewer, watcher, viewerCsrf, update with { Sequence = 2, Plan = null });
        using var forgedHeader = await Publish(viewer, owner, viewerCsrf, update with { Sequence = 3, Plan = null });
        Assert.Equal(HttpStatusCode.Forbidden, foreign.StatusCode);
        Assert.False(foreign.Headers.Contains("X-CoreGrind-Watcher-Count"));
        Assert.Equal(HttpStatusCode.Forbidden, forgedHeader.StatusCode);

        async Task<HttpResponseMessage> Publish(HttpClient client, string expectedOwner, string? csrf, RideUpdate data)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, url) { Content = JsonContent.Create(data) };
            request.Headers.Add("X-CoreGrind-Owner", expectedOwner);
            if (csrf is not null) request.Headers.Add("X-CSRF-TOKEN", csrf);
            return await client.SendAsync(request);
        }
    }

    [Fact]
    public async Task Retention_expires_cheer_requests_of_rides_past_their_live_lifetime_and_keeps_the_total()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var viewer = factory.CreateClient();
        var owner = await Register(rider);
        var cheerer = await Register(viewer);
        var clock = new AccountClock();
        var now = clock.GetUtcNow();
        // Abandoned: never finished or synced, and too old to accept cheers.
        var abandoned = new RideCheerState
            { Id = Guid.NewGuid(), OwnerId = owner, StartedAtUtc = now - LiveRideStore.SessionLifetime - TimeSpan.FromMinutes(1), Total = 2 };
        // Still within the live lifetime, so its requests still guard duplicates and the cooldown.
        var stillLive = new RideCheerState
            { Id = Guid.NewGuid(), OwnerId = owner, StartedAtUtc = now - LiveRideStore.SessionLifetime + TimeSpan.FromMinutes(1), Total = 1 };
        RideCheerRequest Request(RideCheerState ride, DateTimeOffset at) => new()
            { RideId = ride.Id, OwnerId = owner, ViewerId = cheerer, RequestId = Guid.NewGuid(), AcceptedAtUtc = at };

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        db.RideCheers.AddRange(abandoned, stillLive);
        db.RideCheerRequests.AddRange(
            Request(abandoned, abandoned.StartedAtUtc.AddMinutes(10)),
            Request(abandoned, abandoned.StartedAtUtc.AddMinutes(20)),
            Request(stillLive, stillLive.StartedAtUtc.AddMinutes(10)));
        await db.SaveChangesAsync();

        await AccountActivityRetention.PruneAsync(db, now, new AccountActivityRetentionOptions(), CancellationToken.None);

        var requests = await db.RideCheerRequests.AsNoTracking().Where(request => request.OwnerId == owner).ToListAsync();
        Assert.Equal(stillLive.Id, Assert.Single(requests).RideId);
        var kept = await db.RideCheers.AsNoTracking().SingleAsync(ride => ride.OwnerId == owner && ride.Id == abandoned.Id);
        Assert.Equal(2, kept.Total);
        Assert.False(kept.Ended);

        // A late offline activity sync still records the abandoned ride's cheers.
        var cheers = new RideCheers(new LiveRideStore(clock), clock);
        await using var syncScope = factory.Services.CreateAsyncScope();
        var syncDb = syncScope.ServiceProvider.GetRequiredService<AccountDbContext>();
        Assert.Equal(2, await cheers.FinishActivity(syncDb, abandoned.Id, owner, abandoned.StartedAtUtc, default));
    }

    private static async Task<string> Register(HttpClient client)
    {
        var password = "Synthetic Social account 42";
        using var response = await EmailTests.Post(client, "register",
            new RegistrationRequest($"{Guid.NewGuid():N}@example.invalid", password, password));
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
    }

    private static async Task<string> Token(HttpClient client) =>
        (await client.GetFromJsonAsync<Csrf>("/api/v1/account/csrf"))!.Token;

    private sealed record Csrf(string Token);
}
