using System.Net;
using System.Data.Common;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using CoreGrind.Api.Accounts;
using CoreGrind.Api;
using CoreGrind.Api.Social;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Profiles;
using CoreGrind.Core.Workouts;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Npgsql;
using Testcontainers.PostgreSql;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class AccountEndpointsTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string Password = "A long test passphrase 42";
    private const string NewPassword = "A different test passphrase 73";
    private static string NewEmail() => $"{Guid.NewGuid():N}@example.invalid";

    [Fact]
    public async Task Profile_save_rejects_a_different_owner_even_when_revisions_match()
    {
        using var factory = database.CreateFactory();
        using var riderA = factory.CreateClient();
        using var riderB = factory.CreateClient();
        using var registrationA = await Post(riderA, "register", new Credentials(NewEmail(), Password));
        using var registrationB = await Post(riderB, "register", new Credentials(NewEmail(), Password));
        var ownerA = (await registrationA.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        var ownerB = (await registrationB.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        var valuesA = new ProfileValues
        {
            FirstName = "Rider A", LastName = "Original", CountryCode = "SE", WeightKg = 70,
            FtpWatts = 200, FtpStatus = "known",
        };
        var valuesB = valuesA with { FirstName = "Rider B", LastName = "Saved", WeightKg = 80, FtpWatts = 240 };
        using var savedA = await Post(riderA, "profile", new SaveProfileRequest(0, true, valuesA));
        using var savedB = await Post(riderB, "profile", new SaveProfileRequest(0, true, valuesB));
        Assert.Equal(HttpStatusCode.OK, savedA.StatusCode);
        Assert.Equal(HttpStatusCode.OK, savedB.StatusCode);
        var beforeB = await riderB.GetFromJsonAsync<ProfileResponse>("/api/v1/account/profile");
        var beforeA = await riderA.GetFromJsonAsync<ProfileResponse>("/api/v1/account/profile");
        Assert.Equal(1, beforeA!.Revision);
        Assert.Equal(1, beforeB!.Revision);

        var csrf = await riderB.GetFromJsonAsync<JsonElement>("/api/v1/account/csrf");
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/account/profile")
        {
            Content = JsonContent.Create(new SaveProfileRequest(1, false,
                valuesA with { FirstName = "Overwritten", WeightKg = 55, FtpWatts = 300 })),
        };
        request.Headers.Add("X-CSRF-TOKEN", csrf.GetProperty("token").GetString());
        request.Headers.Add("X-CoreGrind-Owner", ownerA);
        using var rejected = await riderB.SendAsync(request);
        Assert.Equal(HttpStatusCode.Conflict, rejected.StatusCode);

        var afterB = await riderB.GetFromJsonAsync<ProfileResponse>("/api/v1/account/profile");
        var afterA = await riderA.GetFromJsonAsync<ProfileResponse>("/api/v1/account/profile");
        Assert.Equal(beforeB, afterB);
        Assert.Equal(beforeA, afterA);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        Assert.Equal(1, await db.MeasurementChanges.CountAsync(change => change.UserId == ownerB));
        Assert.Equal(1, await db.MeasurementChanges.CountAsync(change => change.UserId == ownerA));
        Assert.NotEqual(ownerA, ownerB);
    }

    [Fact]
    public async Task Profile_save_requires_owner_header_for_first_and_later_saves()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var registration = await Post(rider, "register", new Credentials(NewEmail(), Password));
        var owner = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        var values = new ProfileValues
        {
            FirstName = "Test", LastName = "Rider", CountryCode = "SE", FtpWatts = 200, FtpStatus = "known",
        };
        await SetCsrf(rider);
        using var missingFirstSave = await rider.PostAsJsonAsync("/api/v1/account/profile",
            new SaveProfileRequest(0, true, values));
        Assert.Equal(HttpStatusCode.Conflict, missingFirstSave.StatusCode);
        using (var scope = factory.Services.CreateScope())
            Assert.False(await scope.ServiceProvider.GetRequiredService<AccountDbContext>().RiderProfiles
                .AnyAsync(profile => profile.UserId == owner));

        using var firstSave = await Post(rider, "profile", new SaveProfileRequest(0, true, values));
        Assert.Equal(HttpStatusCode.OK, firstSave.StatusCode);
        using var missingLaterSave = await rider.PostAsJsonAsync("/api/v1/account/profile",
            new SaveProfileRequest(1, false, values with { DisplayName = "New name" }));
        Assert.Equal(HttpStatusCode.Conflict, missingLaterSave.StatusCode);
        var loaded = await rider.GetFromJsonAsync<ProfileResponse>("/api/v1/account/profile");
        Assert.Equal(1, loaded!.Revision);
        Assert.NotEqual("New name", loaded.Values.DisplayName);
    }

    [Fact]
    public async Task Welcome_email_is_queued_only_after_first_completed_profile_save()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var barrierRider = factory.CreateClient();
        var email = NewEmail();
        var barrierEmail = NewEmail();
        using var registration = await Post(rider, "register", new Credentials(email, Password));
        registration.EnsureSuccessStatusCode();
        var owner = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        rider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
        foreach (var category in new[] { "trainingMilestones", "trainingReminders", "coreGrindNews" })
        {
            using var preference = await EmailTests.Post(rider, "email-preferences", new { category, enabled = false });
            preference.EnsureSuccessStatusCode();
        }
        var values = new ProfileValues
        {
            FirstName = "Riley <{{appName}}>", LastName = "Rider", DisplayName = "Riley",
            CountryCode = "SE", FtpWatts = 200, FtpStatus = "estimated", Locale = "sv-SE",
        };
        using var completed = await Post(rider, "profile", new SaveProfileRequest(0, true, values));
        completed.EnsureSuccessStatusCode();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        var welcome = await TestConfirmationMail.ReceiveWelcomeAsync(email, timeout.Token);
        Assert.Equal(EmailTemplateKeys.Welcome, welcome.Key);
        Assert.Equal("sv-SE", welcome.Locale);
        Assert.Equal("Riley <{{appName}}>", welcome.Values["firstName"]);
        Assert.Equal("https://coregrind.example.invalid/", welcome.Values["coreGrindUrl"]);

        using var updated = await Post(rider, "profile", new SaveProfileRequest(1, true,
            values with { FirstName = "Updated" }));
        updated.EnsureSuccessStatusCode();
        using var preferenceSave = await Post(rider, "profile", new SaveProfileRequest(2, false, values));
        preferenceSave.EnsureSuccessStatusCode();

        using var barrierRegistration = await Post(barrierRider, "register", new Credentials(barrierEmail, Password));
        barrierRegistration.EnsureSuccessStatusCode();
        using var barrierProfile = await Post(barrierRider, "profile", new SaveProfileRequest(0, true,
            values with { FirstName = "Barrier" }));
        barrierProfile.EnsureSuccessStatusCode();
        _ = await TestConfirmationMail.ReceiveWelcomeAsync(barrierEmail, timeout.Token);
        Assert.False(TestConfirmationMail.TryReceiveWelcome(email, out _));

        using var invalidRider = factory.CreateClient();
        var invalidEmail = NewEmail();
        using var invalidRegistration = await Post(invalidRider, "register", new Credentials(invalidEmail, Password));
        invalidRegistration.EnsureSuccessStatusCode();
        using var rejectedIncomplete = await Post(invalidRider, "profile", new SaveProfileRequest(0, false, values));
        Assert.Equal(HttpStatusCode.BadRequest, rejectedIncomplete.StatusCode);
        using var rejectedInvalid = await Post(invalidRider, "profile", new SaveProfileRequest(0, true,
            values with { FirstName = "" }));
        Assert.Equal(HttpStatusCode.BadRequest, rejectedInvalid.StatusCode);
        using var rejectedStale = await Post(invalidRider, "profile", new SaveProfileRequest(1, true, values));
        Assert.Equal(HttpStatusCode.Conflict, rejectedStale.StatusCode);
        using var invalidBarrier = factory.CreateClient();
        var invalidBarrierEmail = NewEmail();
        using var invalidBarrierRegistration = await Post(invalidBarrier, "register",
            new Credentials(invalidBarrierEmail, Password));
        invalidBarrierRegistration.EnsureSuccessStatusCode();
        using var invalidBarrierProfile = await Post(invalidBarrier, "profile", new SaveProfileRequest(0, true,
            values with { FirstName = "Barrier" }));
        invalidBarrierProfile.EnsureSuccessStatusCode();
        _ = await TestConfirmationMail.ReceiveWelcomeAsync(invalidBarrierEmail, timeout.Token);
        Assert.False(TestConfirmationMail.TryReceiveWelcome(invalidEmail, out _));

        using var unconfirmedRider = factory.CreateClient();
        var unconfirmedEmail = NewEmail();
        using var unconfirmedRegistration = await Post(unconfirmedRider, "register",
            new Credentials(unconfirmedEmail, Password));
        unconfirmedRegistration.EnsureSuccessStatusCode();
        using (var scope = factory.Services.CreateScope())
        {
            var user = await scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>()
                .FindByEmailAsync(unconfirmedEmail);
            user!.EmailConfirmed = false;
            await scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>().UpdateAsync(user);
        }
        using var unconfirmedProfile = await Post(unconfirmedRider, "profile", new SaveProfileRequest(0, true, values));
        unconfirmedProfile.EnsureSuccessStatusCode();
        using var confirmationBarrier = factory.CreateClient();
        var confirmationBarrierEmail = NewEmail();
        using var confirmationBarrierRegistration = await Post(confirmationBarrier, "register",
            new Credentials(confirmationBarrierEmail, Password));
        confirmationBarrierRegistration.EnsureSuccessStatusCode();
        using var confirmationBarrierProfile = await Post(confirmationBarrier, "profile",
            new SaveProfileRequest(0, true, values with { FirstName = "Barrier" }));
        confirmationBarrierProfile.EnsureSuccessStatusCode();
        _ = await TestConfirmationMail.ReceiveWelcomeAsync(confirmationBarrierEmail, timeout.Token);
        Assert.False(TestConfirmationMail.TryReceiveWelcome(unconfirmedEmail, out _));
    }

    [Fact]
    public async Task Friend_request_email_is_sent_once_to_the_recipient_and_request_decisions_are_private()
    {
        const string social = "/api/v1/account/social";
        using var factory = database.CreateFactory();
        using var sender = factory.CreateClient();
        using var recipient = factory.CreateClient();
        using var stranger = factory.CreateClient();
        var senderEmail = NewEmail();
        var recipientEmail = NewEmail();
        var strangerEmail = NewEmail();

        async Task<string> SignIn(HttpClient client, string email, string displayName, bool optOut = false)
        {
            using var registration = await Post(client, "register", new Credentials(email, Password));
            registration.EnsureSuccessStatusCode();
            var user = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
            client.DefaultRequestHeaders.Add("X-CoreGrind-Owner", user);
            if (optOut)
            {
                foreach (var category in new[] { "trainingMilestones", "trainingReminders", "coreGrindNews" })
                {
                    using var preference = await EmailTests.Post(client, "email-preferences", new { category, enabled = false });
                    preference.EnsureSuccessStatusCode();
                }
            }
            using var profile = await Post(client, "profile", new SaveProfileRequest(0, true,
                new ProfileValues
                {
                    FirstName = "Test", LastName = "Rider", DisplayName = displayName,
                    CountryCode = "SE", FtpWatts = 200, FtpStatus = "estimated",
                    AccountVisibility = ProfileRules.PublicVisibility,
                }));
            profile.EnsureSuccessStatusCode();
            return user;
        }

        var senderId = await SignIn(sender, senderEmail, "Sender <One> {{appName}}");
        var recipientId = await SignIn(recipient, recipientEmail, "Recipient", optOut: true);
        var strangerId = await SignIn(stranger, strangerEmail, "Stranger");

        using var first = await sender.PostAsync($"{social}/requests/{recipientId}", null);
        Assert.Equal(HttpStatusCode.NoContent, first.StatusCode);
        using var repeated = await sender.PostAsync($"{social}/requests/{recipientId}", null);
        Assert.Equal(HttpStatusCode.NoContent, repeated.StatusCode);
        using var crossed = await recipient.PostAsync($"{social}/requests/{senderId}", null);
        Assert.Equal(HttpStatusCode.NoContent, crossed.StatusCode);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        var email = await TestConfirmationMail.ReceiveFriendRequestAsync(recipientEmail, timeout.Token);
        Assert.Equal(EmailTemplateKeys.FriendRequest, email.Key);
        Assert.Equal("Sender <One> {{appName}}", email.Values["senderName"]);
        var requestPath = new Uri(email.Values["actionUrl"]);
        Assert.StartsWith("/social/requests/", requestPath.AbsolutePath);
        Assert.True(Guid.TryParse(requestPath.Segments[^1], out _));
        using var anotherRequest = await sender.PostAsync($"{social}/requests/{strangerId}", null);
        Assert.Equal(HttpStatusCode.NoContent, anotherRequest.StatusCode);
        _ = await TestConfirmationMail.ReceiveFriendRequestAsync(strangerEmail, timeout.Token);
        Assert.False(TestConfirmationMail.TryReceiveFriendRequest(recipientEmail, out _));
        Assert.False(TestConfirmationMail.TryReceiveFriendRequest(senderEmail, out _));

        var incoming = await recipient.GetFromJsonAsync<JsonElement>($"{social}/friends");
        var requestId = Assert.Single(incoming.GetProperty("incoming").EnumerateArray()).GetProperty("requestId").GetGuid();
        Assert.Equal(requestId, Guid.Parse(requestPath.Segments[^1]));
        Assert.Equal(requestId, Guid.Parse(requestPath.Segments[^1]));
        using var forbiddenAccept = await stranger.PostAsync($"{social}/requests/{requestId}/accept", null);
        using var forbiddenDecline = await stranger.PostAsync($"{social}/requests/{requestId}/decline", null);
        Assert.Equal(HttpStatusCode.NotFound, forbiddenAccept.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, forbiddenDecline.StatusCode);
        using var accepted = await recipient.PostAsync($"{social}/requests/{requestId}/accept", null);
        Assert.Equal(HttpStatusCode.NoContent, accepted.StatusCode);
    }

    [Fact]
    public async Task Recent_rides_enforce_saved_visibility_without_exposing_recordings()
    {
        const string recent = "/api/v1/social/recent";
        const string dashboard = "/api/v1/social/dashboard";
        const string activities = "/api/v1/activities";
        const string social = "/api/v1/account/social";
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var friend = factory.CreateClient();
        using var stranger = factory.CreateClient();
        using var anonymous = factory.CreateClient();
        var values = new ProfileValues
        {
            FirstName = "Test", LastName = "Rider", DisplayName = "Shared rider", CountryCode = "SE",
            FtpWatts = 200, FtpStatus = "estimated", AccountVisibility = ProfileRules.PublicVisibility,
        };

        async Task<string> SignIn(HttpClient client)
        {
            using var registration = await Post(client, "register", new Credentials(NewEmail(), Password));
            registration.EnsureSuccessStatusCode();
            var user = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
            client.DefaultRequestHeaders.Add("X-CoreGrind-Owner", user);
            using var profile = await Post(client, "profile", new SaveProfileRequest(0, true, values));
            profile.EnsureSuccessStatusCode();
            return user;
        }

        var riderId = await SignIn(rider);
        var friendId = await SignIn(friend);
        var strangerId = await SignIn(stranger);
        using var unauthenticated = await anonymous.GetAsync(recent);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthenticated.StatusCode);
        var initial = await rider.GetFromJsonAsync<JsonElement>($"{activities}/default-visibility");
        Assert.Equal("public", initial.GetProperty("visibility").GetString());

        var avatarVersion = Guid.NewGuid();
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            db.ProfileAvatars.Add(new ProfileAvatar { UserId = riderId, Version = avatarVersion, Image = [1, 2, 3] });
            await db.SaveChangesAsync();
        }
        var fixture = ActivityFitTests.Recording(false);
        ActivityRecording Ride(string name, string? visibility, int offsetMinutes)
        {
            var id = Guid.NewGuid();
            var snapshot = fixture.Snapshot;
            return fixture with
            {
                Id = id, OwnerId = riderId, Name = name, Visibility = visibility, Notes = "Owner-only training notes",
                Snapshot = snapshot with
                {
                    Id = id, OwnerId = riderId,
                    PreparedAtUtc = snapshot.PreparedAtUtc.AddMinutes(offsetMinutes),
                    StartedAtUtc = snapshot.StartedAtUtc!.Value.AddMinutes(offsetMinutes),
                    EndedAtUtc = snapshot.EndedAtUtc!.Value.AddMinutes(offsetMinutes),
                    UpdatedAtUtc = snapshot.UpdatedAtUtc.AddMinutes(offsetMinutes),
                    Events = snapshot.Events.Select(e => e with { AtUtc = e.AtUtc.AddMinutes(offsetMinutes) }).ToArray(),
                },
            };
        }
        async Task<HttpStatusCode> Sync(ActivityRecording recording)
        {
            using var content = new StringContent(ActivityRules.Write(recording), Encoding.UTF8, "application/json");
            using var response = await rider.PostAsync($"{activities}/{recording.Id}/sync", content);
            return response.StatusCode;
        }
        async Task<Guid[]> Feed(HttpClient client) => (await client.GetFromJsonAsync<JsonElement>(recent)).EnumerateArray()
            .Select(item => item.GetProperty("id").GetGuid()).ToArray();
        async Task AssertGet(HttpClient client, string path, HttpStatusCode expected)
        {
            using var response = await client.GetAsync(path);
            Assert.Equal(expected, response.StatusCode);
        }

        var savedWhilePublic = Ride("Saved while public", "public", 0);
        const string privateSourceId = "owner-only-sensor-id";
        ActivitySample Sample(int seconds, double power, double heartRate, double cadence) => new()
        {
            SourceId = privateSourceId, ObservedAtUtc = savedWhilePublic.Snapshot.StartedAtUtc!.Value.AddSeconds(seconds),
            ActiveSeconds = seconds, ContinuityId = "owner-only-continuity", PowerWatts = power, HeartRateBpm = heartRate, CadenceRpm = cadence,
        };
        var publicRide = savedWhilePublic with
        {
            Snapshot = savedWhilePublic.Snapshot with { FtpWatts = 200 },
            Telemetry = new(1, [new(privateSourceId, "Owner-only sensor", "virtual", ["powerWatts", "heartRateBpm", "cadenceRpm"])], [],
                [Sample(1, 0, 130, 80), Sample(2, 170, 144, 90)]),
        };
        var friendsRide = Ride("Friends ride", "friends", 1);
        var legacyRide = Ride("Legacy ride", null, 2);
        using var makePrivate = await Post(rider, "profile", new SaveProfileRequest(1, false,
            values with { AccountVisibility = ProfileRules.PrivateVisibility }));
        makePrivate.EnsureSuccessStatusCode();
        Assert.Equal("private", (await rider.GetFromJsonAsync<JsonElement>($"{activities}/default-visibility")).GetProperty("visibility").GetString());
        Assert.Equal(HttpStatusCode.OK, await Sync(publicRide));
        Assert.Equal(HttpStatusCode.OK, await Sync(publicRide));
        Assert.Equal(HttpStatusCode.OK, await Sync(friendsRide));
        Assert.Equal(HttpStatusCode.OK, await Sync(legacyRide));
        Assert.Equal(HttpStatusCode.BadRequest, await Sync(Ride("Invalid visibility", "everyone", 3)));
        Assert.Equal([publicRide.Id], await Feed(stranger));
        Assert.Equal([publicRide.Id], await Feed(friend));
        Assert.DoesNotContain(publicRide.Id, await Feed(rider));

        var publicLink = $"{recent}/{riderId}/{publicRide.Id}";
        var friendLink = $"{recent}/{riderId}/{friendsRide.Id}";
        var avatar = $"/avatar/{avatarVersion}";
        var shared = await stranger.GetFromJsonAsync<JsonElement>(publicLink);
        Assert.Equal("Shared rider", shared.GetProperty("riderName").GetString());
        Assert.Equal("Saved while public", shared.GetProperty("name").GetString());
        Assert.Equal(60, shared.GetProperty("activeSeconds").GetDouble());
        Assert.Equal(7, shared.EnumerateObject().Count());
        var graph = await stranger.GetFromJsonAsync<JsonElement>(publicLink + "/graph");
        Assert.Equal(4, graph.EnumerateObject().Count());
        Assert.Equal(140, Assert.Single(graph.GetProperty("profile").GetProperty("segments").EnumerateArray()).GetProperty("a").GetDouble());
        Assert.Equal([0d, 170], graph.GetProperty("power").GetProperty("points").EnumerateArray().Select(p => p.GetProperty("value").GetDouble()));
        Assert.Equal(144, graph.GetProperty("heartRate").GetProperty("maximum").GetDouble());
        Assert.Equal(90, graph.GetProperty("cadence").GetProperty("maximum").GetDouble());
        Assert.DoesNotContain("owner-only", graph.GetRawText(), StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("ftpWatts", graph.GetRawText(), StringComparison.OrdinalIgnoreCase);
        await AssertGet(anonymous, publicLink + "/graph", HttpStatusCode.Unauthorized);
        await AssertGet(stranger, publicLink + avatar, HttpStatusCode.OK);
        await AssertGet(stranger, friendLink, HttpStatusCode.NotFound);
        await AssertGet(stranger, friendLink + "/graph", HttpStatusCode.NotFound);
        await AssertGet(stranger, friendLink + avatar, HttpStatusCode.NotFound);
        await AssertGet(stranger, $"{recent}/{riderId}/{legacyRide.Id}", HttpStatusCode.NotFound);
        await AssertGet(stranger, $"{activities}/{publicRide.Id}", HttpStatusCode.NotFound);
        await AssertGet(stranger, $"{activities}/{publicRide.Id}/fit", HttpStatusCode.NotFound);

        using var request = await rider.PostAsync($"{social}/requests/{friendId}", null);
        request.EnsureSuccessStatusCode();
        Assert.Equal([publicRide.Id], await Feed(friend));
        await AssertGet(anonymous, dashboard, HttpStatusCode.Unauthorized);
        var pendingDashboard = await friend.GetFromJsonAsync<JsonElement>(dashboard);
        Assert.Empty(pendingDashboard.GetProperty("recentRides").EnumerateArray());
        Assert.True(pendingDashboard.GetProperty("onlineCount").GetInt32() >= 3);
        var incoming = await friend.GetFromJsonAsync<JsonElement>($"{social}/friends");
        var requestId = Assert.Single(incoming.GetProperty("incoming").EnumerateArray()).GetProperty("requestId").GetGuid();
        using var accepted = await friend.PostAsync($"{social}/requests/{requestId}/accept", null);
        accepted.EnsureSuccessStatusCode();
        Assert.Equal([friendsRide.Id, publicRide.Id], await Feed(friend));
        await AssertGet(friend, friendLink, HttpStatusCode.OK);
        await AssertGet(friend, friendLink + "/graph", HttpStatusCode.OK);
        await AssertGet(friend, friendLink + avatar, HttpStatusCode.OK);

        var latest = Ride("Latest friend ride", "public", 4);
        var nextLatest = Ride("Another friend ride", "friends", 3);
        Assert.Equal(HttpStatusCode.OK, await Sync(latest));
        Assert.Equal(HttpStatusCode.OK, await Sync(nextLatest));
        var store = factory.Services.GetRequiredService<LiveRideStore>();
        var liveFriendId = Guid.NewGuid();
        var liveStrangerId = Guid.NewGuid();
        var update = new RideUpdate(factory.Services.GetRequiredService<TimeProvider>().GetUtcNow(),
            1, "running", 0, null, null, null, new RidePlan(null, null));
        Assert.Equal(204, store.Publish(liveFriendId, riderId, "Shared rider", update, friends: [friendId]));
        Assert.Equal(204, store.Publish(liveStrangerId, strangerId, "Stranger", update));

        var friendsDashboard = await friend.GetFromJsonAsync<JsonElement>(dashboard);
        Assert.Equal(liveFriendId, Assert.Single(friendsDashboard.GetProperty("liveRides").EnumerateArray()).GetProperty("id").GetGuid());
        Assert.Equal([latest.Id, nextLatest.Id, friendsRide.Id], friendsDashboard.GetProperty("recentRides")
            .EnumerateArray().Select(ride => ride.GetProperty("id").GetGuid()).ToArray());

        using var removed = await friend.DeleteAsync($"{social}/friends/{requestId}");
        removed.EnsureSuccessStatusCode();
        await AssertGet(friend, friendLink, HttpStatusCode.NotFound);
        await AssertGet(friend, friendLink + "/graph", HttpStatusCode.NotFound);
        await AssertGet(friend, friendLink + avatar, HttpStatusCode.NotFound);
        var afterRemoval = await friend.GetFromJsonAsync<JsonElement>(dashboard);
        Assert.Empty(afterRemoval.GetProperty("liveRides").EnumerateArray());
        Assert.Empty(afterRemoval.GetProperty("recentRides").EnumerateArray());

        var fitBeforeVisibilityChange = await rider.GetByteArrayAsync($"{activities}/{publicRide.Id}/fit");
        var edit = new { publicRide.Name, publicRide.Notes, publicRide.Rpe, ExpectedRevision = 1, Visibility = "private" };
        using var unauthorizedEdit = await stranger.PostAsJsonAsync($"{activities}/{publicRide.Id}/metadata", edit);
        Assert.Equal(HttpStatusCode.NotFound, unauthorizedEdit.StatusCode);
        using var changed = await rider.PostAsJsonAsync($"{activities}/{publicRide.Id}/metadata", edit);
        changed.EnsureSuccessStatusCode();
        using var stale = await rider.PostAsJsonAsync($"{activities}/{publicRide.Id}/metadata", edit with { Visibility = "public" });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(HttpStatusCode.OK, await Sync(publicRide));
        await AssertGet(stranger, publicLink, HttpStatusCode.NotFound);
        await AssertGet(stranger, publicLink + "/graph", HttpStatusCode.NotFound);
        await AssertGet(stranger, publicLink + avatar, HttpStatusCode.NotFound);
        var saved = await rider.GetFromJsonAsync<JsonElement>($"{activities}/{publicRide.Id}");
        Assert.Equal("private", saved.GetProperty("record").GetProperty("visibility").GetString());
        Assert.Equal(fitBeforeVisibilityChange, await rider.GetByteArrayAsync($"{activities}/{publicRide.Id}/fit"));
    }

    [Fact]
    public async Task Find_people_and_friend_requests_follow_visibility_and_recipient_permissions()
    {
        const string social = "/api/v1/account/social";
        using var factory = database.CreateFactory();
        using var alice = factory.CreateClient();
        using var bob = factory.CreateClient();
        using var privateRider = factory.CreateClient();
        using var unfinished = factory.CreateClient();
        using var anonymous = factory.CreateClient();
        var term = $"Lind-{Guid.NewGuid():N}";

        async Task<string> SignIn(HttpClient client, string first, string visibility, bool complete = true)
        {
            using var registration = await Post(client, "register", new Credentials(NewEmail(), Password));
            registration.EnsureSuccessStatusCode();
            var id = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
            client.DefaultRequestHeaders.Add("X-CoreGrind-Owner", id);
            if (complete)
            {
                var profile = new ProfileValues
                {
                    FirstName = first, LastName = term, CountryCode = "SE", FtpWatts = 200,
                    FtpStatus = "estimated", AccountVisibility = visibility,
                };
                using var response = await Post(client, "profile", new SaveProfileRequest(0, true, profile));
                response.EnsureSuccessStatusCode();
            }
            return id;
        }

        async Task<JsonElement> Get(HttpClient client, string path) =>
            await client.GetFromJsonAsync<JsonElement>($"{social}/{path}");
        async Task<int> Count(HttpClient client) => (await Get(client, "requests/count")).GetProperty("count").GetInt32();
        async Task AssertPost(HttpClient client, string path, HttpStatusCode expected)
        {
            using var response = await client.PostAsync($"{social}/requests/{path}", null);
            Assert.Equal(expected, response.StatusCode);
        }
        async Task AssertCancel(HttpClient client, Guid id, HttpStatusCode expected)
        {
            using var response = await client.DeleteAsync($"{social}/requests/{id}");
            Assert.Equal(expected, response.StatusCode);
        }

        var aliceId = await SignIn(alice, "Alice", ProfileRules.PublicVisibility);
        var bobId = await SignIn(bob, "Bob", ProfileRules.PublicVisibility);
        var privateId = await SignIn(privateRider, "Charlie", ProfileRules.PrivateVisibility);
        var unfinishedId = await SignIn(unfinished, "Drew", ProfileRules.PublicVisibility, complete: false);
        var avatarVersion = Guid.NewGuid();
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            var profile = await db.RiderProfiles.SingleAsync(p => p.UserId == bobId);
            profile.Values = profile.Values with { AccountVisibility = ProfileRules.FriendsVisibility };
            db.ProfileAvatars.Add(new ProfileAvatar { UserId = bobId, Version = avatarVersion, Image = [1, 2, 3] });
            await db.SaveChangesAsync();
        }

        var search = $"people?q={term.ToUpperInvariant()}";
        using var unauthorized = await anonymous.GetAsync($"{social}/{search}");
        Assert.Equal(HttpStatusCode.Unauthorized, unauthorized.StatusCode);
        var person = Assert.Single((await Get(alice, search)).EnumerateArray());
        Assert.Equal(bobId, person.GetProperty("id").GetString());
        Assert.Equal("none", person.GetProperty("relationship").GetString());
        Assert.Equal(avatarVersion, person.GetProperty("avatarVersion").GetGuid());
        Assert.Empty((await Get(alice, "people?q=%25%25")).EnumerateArray());
        Assert.Equal(aliceId, Assert.Single((await Get(bob, search)).EnumerateArray()).GetProperty("id").GetString());
        var avatarPath = $"{social}/people/{bobId}/avatar/{avatarVersion}";
        using var avatar = await alice.GetAsync(avatarPath);
        Assert.Equal(HttpStatusCode.OK, avatar.StatusCode);
        Assert.Equal("image/png", avatar.Content.Headers.ContentType?.MediaType);

        alice.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        await AssertPost(alice, bobId, HttpStatusCode.BadRequest);
        await SetCsrf(alice);
        await AssertPost(alice, aliceId, HttpStatusCode.NotFound);
        await AssertPost(alice, privateId, HttpStatusCode.NotFound);
        await AssertPost(alice, unfinishedId, HttpStatusCode.NotFound);
        await Task.WhenAll(AssertPost(alice, bobId, HttpStatusCode.NoContent),
            AssertPost(alice, bobId, HttpStatusCode.NoContent));
        await AssertPost(bob, aliceId, HttpStatusCode.NoContent);
        Assert.Equal(1, await Count(bob));
        Assert.Equal(0, await Count(alice));
        Assert.Equal(bobId, Assert.Single((await Get(alice, "friends")).GetProperty("outgoing").EnumerateArray()).GetProperty("id").GetString());
        Assert.Empty((await Get(privateRider, "friends")).GetProperty("outgoing").EnumerateArray());
        Assert.Equal("outgoing", Assert.Single((await Get(alice, search)).EnumerateArray()).GetProperty("relationship").GetString());
        Assert.Equal("incoming", Assert.Single((await Get(bob, search)).EnumerateArray()).GetProperty("relationship").GetString());
        var request = Assert.Single((await Get(bob, "friends")).GetProperty("incoming").EnumerateArray()).GetProperty("requestId").GetGuid();
        await AssertPost(alice, $"{request}/accept", HttpStatusCode.NotFound);
        await AssertPost(privateRider, $"{request}/decline", HttpStatusCode.NotFound);
        await AssertPost(bob, $"{request}/decline", HttpStatusCode.NoContent);
        Assert.Equal(0, await Count(bob));
        Assert.Empty((await Get(alice, "friends")).GetProperty("outgoing").EnumerateArray());

        await AssertPost(alice, bobId, HttpStatusCode.NoContent);
        await AssertPost(privateRider, bobId, HttpStatusCode.NoContent);
        await AssertPost(bob, $"{request}/accept", HttpStatusCode.NotFound);
        var cancelled = Assert.Single((await Get(alice, "friends")).GetProperty("outgoing").EnumerateArray()).GetProperty("requestId").GetGuid();
        Assert.Equal(2, await Count(bob));
        await AssertCancel(bob, cancelled, HttpStatusCode.NotFound);
        await AssertCancel(privateRider, cancelled, HttpStatusCode.NotFound);
        alice.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        await AssertCancel(alice, cancelled, HttpStatusCode.BadRequest);
        await SetCsrf(alice);
        await AssertCancel(alice, cancelled, HttpStatusCode.NoContent);
        Assert.Empty((await Get(alice, "friends")).GetProperty("outgoing").EnumerateArray());
        Assert.Equal(1, await Count(bob));
        var remaining = Assert.Single((await Get(bob, "friends")).GetProperty("incoming").EnumerateArray());
        Assert.Equal(privateId, remaining.GetProperty("id").GetString());
        Assert.Equal("none", Assert.Single((await Get(alice, search)).EnumerateArray()).GetProperty("relationship").GetString());

        await AssertPost(alice, bobId, HttpStatusCode.NoContent);
        await AssertCancel(alice, cancelled, HttpStatusCode.NotFound);
        await AssertPost(bob, $"{remaining.GetProperty("requestId").GetGuid()}/decline", HttpStatusCode.NoContent);
        request = Assert.Single((await Get(alice, "friends")).GetProperty("outgoing").EnumerateArray()).GetProperty("requestId").GetGuid();
        Assert.NotEqual(cancelled, request);
        await AssertPost(bob, $"{request}/accept", HttpStatusCode.NoContent);
        await AssertCancel(alice, request, HttpStatusCode.NotFound);
        await AssertPost(bob, $"{request}/accept", HttpStatusCode.NoContent);
        Assert.Equal(0, await Count(bob));
        Assert.Empty((await Get(alice, "friends")).GetProperty("outgoing").EnumerateArray());
        Assert.Equal(bobId, Assert.Single((await Get(alice, "friends")).GetProperty("friends").EnumerateArray()).GetProperty("id").GetString());
        Assert.Equal(aliceId, Assert.Single((await Get(bob, "friends")).GetProperty("friends").EnumerateArray()).GetProperty("id").GetString());

        var saved = (await bob.GetFromJsonAsync<ProfileResponse>("/api/v1/account/profile"))!;
        using var makePrivate = await Post(bob, "profile", new SaveProfileRequest(saved.Revision, false,
            saved.Values with { AccountVisibility = ProfileRules.PrivateVisibility }));
        makePrivate.EnsureSuccessStatusCode();
        Assert.Empty((await Get(alice, search)).EnumerateArray());
        await AssertPost(alice, bobId, HttpStatusCode.NotFound);
        using var hiddenAvatar = await privateRider.GetAsync(avatarPath);
        Assert.Equal(HttpStatusCode.NotFound, hiddenAvatar.StatusCode);

        using var unauthorizedRemoval = await privateRider.DeleteAsync($"{social}/friends/{request}");
        Assert.Equal(HttpStatusCode.NotFound, unauthorizedRemoval.StatusCode);
        using var removed = await alice.DeleteAsync($"{social}/friends/{request}");
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Empty((await Get(alice, "friends")).GetProperty("friends").EnumerateArray());
        Assert.Empty((await Get(bob, "friends")).GetProperty("friends").EnumerateArray());
    }

    [Fact]
    public async Task Sign_in_history_and_foreground_activity_have_separate_accounting()
    {
        var clock = new AccountClock();
        using var root = database.CreateFactory();
        using var factory = root.WithWebHostBuilder(builder =>
            builder.ConfigureServices(services => services.AddSingleton<TimeProvider>(clock)));
        using var rider = factory.CreateClient();
        using var login = factory.CreateClient();
        var email = NewEmail();
        rider.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0) Chrome/133.0.0.0 Edg/134.0.0.0");
        using var registration = await Post(rider, "register", new Credentials(email, Password));
        registration.EnsureSuccessStatusCode();
        var owner = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var history = db.AccountSignIns.AsNoTracking().Where(row => row.UserId == owner);
        Task<DateTimeOffset> LastActive() => db.AccountActivity.Where(row => row.UserId == owner)
            .Select(row => row.LastActiveAtUtc).SingleAsync();
        var first = Assert.Single(await history.ToListAsync());
        Assert.Equal("login", first.Kind);
        Assert.Equal("Edge", first.BrowserFamily);
        Assert.Equal(134, first.BrowserMajorVersion);
        Assert.Equal("Windows", first.OperatingSystem);
        Assert.Equal(first.SignedInAtUtc, await LastActive());

        using var failed = await Post(login, "login", new Credentials(email, NewPassword));
        Assert.Equal(HttpStatusCode.Unauthorized, failed.StatusCode);
        clock.Advance(TimeSpan.FromMinutes(10));
        using var session = await rider.GetAsync("/api/v1/account/session");
        session.EnsureSuccessStatusCode();
        Assert.Equal(first.SignedInAtUtc, await LastActive());
        rider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
        using var badCsrf = await rider.PostAsync("/api/v1/account/last-active", null);
        Assert.Equal(HttpStatusCode.BadRequest, badCsrf.StatusCode);
        using var early = await Post(rider, "last-active", new { });
        Assert.Equal(HttpStatusCode.NoContent, early.StatusCode);
        Assert.Equal(first.SignedInAtUtc, await LastActive());

        clock.Advance(TimeSpan.FromMinutes(7));
        rider.DefaultRequestHeaders.Remove("X-CoreGrind-Owner");
        rider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", "another-account");
        using var wrongOwner = await Post(rider, "last-active", new { });
        Assert.Equal(HttpStatusCode.Conflict, wrongOwner.StatusCode);
        Assert.Equal(first.SignedInAtUtc, await LastActive());
        rider.DefaultRequestHeaders.Remove("X-CoreGrind-Owner");
        rider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
        var foreground = await Task.WhenAll(Enumerable.Range(0, 3)
            .Select(_ => rider.PostAsync("/api/v1/account/last-active", null)));
        foreach (var response in foreground)
        {
            using (response) Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        }
        var activityAt = await LastActive();
        Assert.Equal(first.SignedInAtUtc.AddMinutes(17), activityAt);
        Assert.Single(await history.ToListAsync());

        login.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (iPhone) FxiOS/138.0 Mobile/15E148 Safari/605.1");
        clock.Advance(TimeSpan.FromMinutes(1));
        using var successful = await Post(login, "login", new Credentials(email, Password, RememberMe: true));
        successful.EnsureSuccessStatusCode();
        var latest = await history.SingleAsync(row => row.Id != first.Id);
        Assert.Equal("login", latest.Kind);
        Assert.Equal("Firefox", latest.BrowserFamily);
        Assert.Equal(138, latest.BrowserMajorVersion);
        Assert.Equal("iOS", latest.OperatingSystem);
        Assert.Equal(activityAt.AddMinutes(1), await LastActive());
        Assert.Equal(2, await history.CountAsync());
    }

    [Fact]
    public async Task Configurable_retention_clears_ips_and_expires_browser_history()
    {
        using var root = database.CreateFactory();
        using var factory = root.WithWebHostBuilder(builder =>
        {
            builder.UseSetting("Accounts:ActivityRetention:IpDays", "3");
            builder.UseSetting("Accounts:ActivityRetention:HistoryDays", "7");
        });
        using var rider = factory.CreateClient();
        using var registration = await Post(rider, "register", new Credentials(NewEmail(), Password));
        registration.EnsureSuccessStatusCode();
        var owner = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var options = scope.ServiceProvider.GetRequiredService<IOptions<AccountActivityRetentionOptions>>().Value;
        Assert.Equal(3, options.IpDays);
        Assert.Equal(7, options.HistoryDays);
        var now = DateTimeOffset.UtcNow;
        var address = IPAddress.Parse("192.0.2.7");
        AccountSignIn WithAge(int days) => new(Guid.NewGuid(), owner, now.AddDays(-days),
            "login", address, "Chrome", 133, "Linux");
        ConnectionDiagnostic Fault(int days) => new(Guid.NewGuid(), "linkLost", now.AddDays(-days), now.AddDays(-days),
            null, null, null, null, null, owner, null, "Chrome", 133, "Linux");
        var fresh = WithAge(2);
        var expiredIp = WithAge(4);
        var expiredHistory = WithAge(8);
        var oldFault = Fault(8);
        var newFault = Fault(2);
        db.AccountSignIns.AddRange(fresh, expiredIp, expiredHistory);
        db.ConnectionDiagnostics.AddRange(oldFault, newFault);
        var expiredSession = new RevokedBrowserSession(Guid.NewGuid().ToString("N"), now.AddSeconds(-1));
        var liveRevocation = new RevokedBrowserSession(Guid.NewGuid().ToString("N"), now.AddDays(1));
        db.RevokedBrowserSessions.AddRange(expiredSession, liveRevocation);
        await db.SaveChangesAsync();

        await AccountActivityRetention.PruneAsync(db, now, options, CancellationToken.None);
        await AccountActivityRetention.PruneAsync(db, now, options, CancellationToken.None);
        var signIns = await db.AccountSignIns.AsNoTracking().Where(row => row.UserId == owner).ToListAsync();
        Assert.Equal(address, signIns.Single(row => row.Id == fresh.Id).ClientIp);
        var retained = signIns.Single(row => row.Id == expiredIp.Id);
        Assert.Null(retained.ClientIp);
        Assert.Equal(133, retained.BrowserMajorVersion);
        Assert.DoesNotContain(signIns, row => row.Id == expiredHistory.Id);
        var diagnostics = await db.ConnectionDiagnostics.AsNoTracking().Where(row => row.UserId == owner).ToListAsync();
        var older = diagnostics.Single(row => row.Id == oldFault.Id);
        Assert.Equal("linkLost", older.Kind);
        Assert.Null(older.BrowserFamily);
        Assert.Null(older.BrowserMajorVersion);
        Assert.Null(older.OperatingSystem);
        Assert.Equal("Chrome", diagnostics.Single(row => row.Id == newFault.Id).BrowserFamily);
        Assert.True(await db.AccountActivity.AnyAsync(row => row.UserId == owner));
        Assert.False(await db.RevokedBrowserSessions.AnyAsync(row => row.TicketDigest == expiredSession.TicketDigest));
        Assert.True(await db.RevokedBrowserSessions.AnyAsync(row => row.TicketDigest == liveRevocation.TicketDigest));
    }

    [Fact]
    public async Task Profile_requires_ftp_at_setup_and_rejects_changes_below_ten_watts()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var registration = await Post(rider, "register", new Credentials(NewEmail(), Password));
        registration.EnsureSuccessStatusCode();
        var values = new ProfileValues { FirstName = "Test", LastName = "Rider", CountryCode = "SE" };
        var initial = (await rider.GetFromJsonAsync<ProfileResponse>("/api/v1/account/profile"))!;
        Assert.Null(initial.Values.FtpWatts);
        using var missing = await Post(rider, "profile", new SaveProfileRequest(0, true, values));
        Assert.Equal(HttpStatusCode.BadRequest, missing.StatusCode);
        using var belowMinimum = await Post(rider, "profile",
            new SaveProfileRequest(0, true, values with { FtpWatts = 9.9, FtpStatus = "estimated" }));
        Assert.Equal(HttpStatusCode.BadRequest, belowMinimum.StatusCode);
        var valid = values with { FtpWatts = 10, FtpStatus = "estimated" };
        using var completed = await Post(rider, "profile", new SaveProfileRequest(0, true, valid));
        completed.EnsureSuccessStatusCode();
        using var cleared = await Post(rider, "profile", new SaveProfileRequest(1, false, values));
        Assert.Equal(HttpStatusCode.BadRequest, cleared.StatusCode);
        using var lowered = await Post(rider, "profile", new SaveProfileRequest(1, false, valid with { FtpWatts = 9 }));
        Assert.Equal(HttpStatusCode.BadRequest, lowered.StatusCode);
    }

    [Fact]
    public async Task Profile_defaults_to_dark_and_retains_saved_system_appearance()
    {
        const string endpoint = "/api/v1/account/profile";
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var registration = await Post(rider, "register", new Credentials(NewEmail(), Password));
        registration.EnsureSuccessStatusCode();

        var initial = (await rider.GetFromJsonAsync<ProfileResponse>(endpoint))!;
        Assert.Equal("coregrind", initial.Values.ThemeFamily);
        Assert.Equal("dark", initial.Values.ThemeAppearance);

        var values = initial.Values with
        {
            FirstName = "Test", LastName = "Rider", CountryCode = "SE",
            FtpWatts = 200, FtpStatus = "estimated", ThemeAppearance = "system",
        };
        using var saved = await Post(rider, "profile", new SaveProfileRequest(initial.Revision, true, values));
        saved.EnsureSuccessStatusCode();
        var restored = (await rider.GetFromJsonAsync<ProfileResponse>(endpoint))!;
        Assert.Equal("system", restored.Values.ThemeAppearance);
    }

    [Fact]
    public async Task Ftp_backfill_only_applies_to_accounts_existing_at_migration_without_a_value()
    {
        await using var legacyDb = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await legacyDb.StartAsync();
        using var factory = database.CreateFactory(legacyDb.GetConnectionString());
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        await db.GetService<IMigrator>().MigrateAsync("20261203164618_AddConnectionDiagnostics");
        using var missing = factory.CreateClient();
        using var known = factory.CreateClient();
        using var unfinished = factory.CreateClient();
        async Task<string> Register(HttpClient rider)
        {
            using var registration = await Post(rider, "register", new Credentials(NewEmail(), Password));
            registration.EnsureSuccessStatusCode();
            return (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        }

        async Task<AccountUser> SeedLegacyUser()
        {
            var email = NewEmail();
            var user = new AccountUser { UserName = email, Email = email };
            var passwordHash = new PasswordHasher<AccountUser>().HashPassword(user, Password);
            var normalized = email.ToUpperInvariant();
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO "AspNetUsers" ("Id", "UserName", "NormalizedUserName", "Email", "NormalizedEmail",
                    "PasswordHash", "EmailConfirmed", "PhoneNumberConfirmed", "TwoFactorEnabled",
                    "LockoutEnabled", "AccessFailedCount", "SecurityStamp", "ConcurrencyStamp")
                VALUES ({user.Id}, {email}, {normalized}, {email}, {normalized}, {passwordHash},
                    false, false, false, true, 0, {Guid.NewGuid().ToString()}, {Guid.NewGuid().ToString()});
                """);
            return user;
        }
        var missingUser = await SeedLegacyUser();
        var knownUser = await SeedLegacyUser();
        var unfinishedUser = await SeedLegacyUser();
        var missingId = missingUser.Id;
        var knownId = knownUser.Id;
        var unfinishedId = unfinishedUser.Id;
        var completedAt = DateTimeOffset.UtcNow;
        Task<int> SeedLegacyProfile(string userId, int revision, double? ftpWatts, string ftpStatus) =>
            db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO rider_profiles
                    (user_id, revision, onboarding_version, completed_at_utc, updated_at_utc,
                     first_name, last_name, display_name, country_code, locale, time_zone, unit_system,
                     equipment_intent, theme_family, theme_appearance, ftp_watts, ftp_status, weight_kg)
                VALUES ({userId}, {revision}, 1, {completedAt}, {completedAt},
                    'Test', 'Rider', '', 'SE', 'en', 'UTC', 'metric',
                    'later', 'coregrind', 'system', CAST({ftpWatts} AS double precision), {ftpStatus}, 70)
                """);
        await SeedLegacyProfile(missingId, 4, null, "unknown");
        await SeedLegacyProfile(knownId, 5, 240, "known");
        await db.Database.MigrateAsync();
        await db.Database.MigrateAsync();
        Assert.False(await db.AccountSignIns.AnyAsync());
        Assert.False(await db.AccountActivity.AnyAsync());
        using var missingLogin = await Post(missing, "login", new Credentials(missingUser.Email, Password));
        using var knownLogin = await Post(known, "login", new Credentials(knownUser.Email, Password));
        using var unfinishedLogin = await Post(unfinished, "login", new Credentials(unfinishedUser.Email, Password));
        missingLogin.EnsureSuccessStatusCode();
        knownLogin.EnsureSuccessStatusCode();
        unfinishedLogin.EnsureSuccessStatusCode();

        var updated = (await missing.GetFromJsonAsync<ProfileResponse>("/api/v1/account/profile"))!;
        Assert.Equal(200, updated.Values.FtpWatts);
        Assert.Equal("estimated", updated.Values.FtpStatus);
        Assert.Equal(5, updated.Revision);
        Assert.Equal(70, updated.Values.WeightKg);
        var unchanged = (await known.GetFromJsonAsync<ProfileResponse>("/api/v1/account/profile"))!;
        Assert.Equal(240, unchanged.Values.FtpWatts);
        Assert.Equal(5, unchanged.Revision);
        var seeded = (await unfinished.GetFromJsonAsync<ProfileResponse>("/api/v1/account/profile"))!;
        Assert.Equal(200, seeded.Values.FtpWatts);
        Assert.Null(seeded.CompletedAtUtc);
        var history = await db.MeasurementChanges.OrderBy(change => change.UserId).ToListAsync();
        Assert.Equal(new[] { missingId, unfinishedId }.Order(), history.Select(change => change.UserId).Order());
        Assert.All(history, change => Assert.Equal(200, change.FtpWatts));

        using var newRider = factory.CreateClient();
        await Register(newRider);
        var fresh = (await newRider.GetFromJsonAsync<ProfileResponse>("/api/v1/account/profile"))!;
        Assert.Null(fresh.Values.FtpWatts);
    }

    [Fact]
    public async Task Connection_diagnostics_require_current_owner_and_safe_structured_events()
    {
        const string endpoint = "/api/v1/account/connection-diagnostics";
        const string ownerHeader = "X-CoreGrind-Owner";
        var occurredAtUtc = DateTimeOffset.FromUnixTimeMilliseconds(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        var issue = new
        {
            kind = "ftmsAckTimeout", profile = "fitnessMachine", model = "stagesSb20",
            opcode = 5, occurredAtUtc, frontendBuildId = TestFrontendBuildId,
        };
        var batch = new { events = new[] { issue } };
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var anonymous = factory.CreateClient();
        rider.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/133.0.0.0 Safari/537.36");
        using var unauthorized = await anonymous.PostAsJsonAsync(endpoint, batch);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthorized.StatusCode);

        using var registration = await Post(rider, "register", new Credentials(NewEmail(), Password));
        registration.EnsureSuccessStatusCode();
        var owner = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        rider.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        rider.DefaultRequestHeaders.Add(ownerHeader, owner);
        using var missingCsrf = await rider.PostAsJsonAsync(endpoint, batch);
        Assert.Equal(HttpStatusCode.BadRequest, missingCsrf.StatusCode);
        await SetCsrf(rider);

        rider.DefaultRequestHeaders.Remove(ownerHeader);
        rider.DefaultRequestHeaders.Add(ownerHeader, "another-account");
        using var wrongOwner = await rider.PostAsJsonAsync(endpoint, batch);
        Assert.Equal(HttpStatusCode.Conflict, wrongOwner.StatusCode);

        rider.DefaultRequestHeaders.Remove(ownerHeader);
        rider.DefaultRequestHeaders.Add(ownerHeader, owner);
        using var untrusted = await rider.PostAsJsonAsync(endpoint, new
        {
            events = new[] { new { issue.kind, issue.occurredAtUtc, issue.opcode, message = "raw error" } },
        });
        Assert.Equal(HttpStatusCode.BadRequest, untrusted.StatusCode);
        using var invalidOpcode = await rider.PostAsJsonAsync(endpoint, new
        {
            events = new[] { new { issue.kind, issue.occurredAtUtc, opcode = 127 } },
        });
        Assert.Equal(HttpStatusCode.BadRequest, invalidOpcode.StatusCode);
        using var invalidSession = await rider.PostAsJsonAsync(endpoint, new
        {
            events = new[] { new { issue.kind, issue.occurredAtUtc, issue.opcode, sessionId = Guid.Empty } },
        });
        Assert.Equal(HttpStatusCode.BadRequest, invalidSession.StatusCode);
        using var oversized = await rider.PostAsJsonAsync(endpoint, new { events = Enumerable.Repeat(issue, 13) });
        Assert.Equal(HttpStatusCode.BadRequest, oversized.StatusCode);

        using var accepted = await rider.PostAsJsonAsync(endpoint, batch);
        Assert.Equal(HttpStatusCode.NoContent, accepted.StatusCode);
        rider.DefaultRequestHeaders.UserAgent.Clear();
        rider.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0) Firefox/137.0");
        using var replayed = await rider.PostAsJsonAsync(endpoint, batch);
        Assert.Equal(HttpStatusCode.NoContent, replayed.StatusCode);
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var saved = Assert.Single(await db.ConnectionDiagnostics.Where(entry => entry.OccurredAtUtc == occurredAtUtc).ToListAsync());
        Assert.Equal("ftmsAckTimeout", saved.Kind);
        Assert.Equal("fitnessMachine", saved.Profile);
        Assert.Equal("stagesSb20", saved.Model);
        Assert.Equal(5, saved.Opcode);
        Assert.True(saved.ReceivedAtUtc >= occurredAtUtc);
        Assert.Null(saved.ResultCode);
        Assert.Equal(owner, saved.UserId);
        Assert.Null(saved.SessionId);
        Assert.Equal("Headless Chrome", saved.BrowserFamily);
        Assert.Equal(133, saved.BrowserMajorVersion);
        Assert.Equal("Linux", saved.OperatingSystem);
        Assert.Equal(TestFrontendBuildId, saved.FrontendBuildId);
        Assert.Equal(ApplicationBuild.BuildId, saved.BackendBuildId);
    }

    [Fact]
    public async Task Bluetooth_debug_requires_opt_in_and_is_deduplicated_and_private_to_the_saved_activity()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var other = factory.CreateClient();
        async Task<string> SignIn(HttpClient client)
        {
            using var registration = await Post(client, "register", new Credentials(NewEmail(), Password));
            registration.EnsureSuccessStatusCode();
            var user = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
            client.DefaultRequestHeaders.Add("X-CoreGrind-Owner", user);
            await SetCsrf(client);
            return user;
        }

        var owner = await SignIn(rider);
        await SignIn(other);
        var recording = ActivityFitTests.Recording(false);
        recording = recording with { OwnerId = owner, Snapshot = recording.Snapshot with { OwnerId = owner } };
        var route = $"/api/v1/activities/{recording.Id}";
        var endpoint = $"{route}/bluetooth-debug";
        var packet = new
        {
            timestampUtc = DateTimeOffset.UtcNow, monotonicMilliseconds = 125,
            capture = Guid.NewGuid(), kind = "ftms.controlPoint.write", device = 1,
            packetHex = "056400", packetBytes = 3, fields = new { opcode = 5 },
        };
        var batch = new { version = 1, id = Guid.NewGuid(), events = new[] { packet }, frontendBuildId = TestFrontendBuildId };
        Assert.Equal(HttpStatusCode.Forbidden, (await rider.PostAsJsonAsync(endpoint, batch)).StatusCode);
        var profile = new ProfileValues
        {
            FirstName = "Test", LastName = "Rider", CountryCode = "SE",
            FtpWatts = 200, FtpStatus = "estimated", BluetoothDebugEnabled = true,
        };
        using var saved = await Post(rider, "profile", new SaveProfileRequest(0, true, profile));
        saved.EnsureSuccessStatusCode();
        var savedProfile = (await saved.Content.ReadFromJsonAsync<ProfileResponse>())!;
        Assert.True(savedProfile.Values.BluetoothDebugEnabled);
        Assert.Equal(HttpStatusCode.BadRequest, (await rider.PostAsJsonAsync(endpoint,
            new { version = 1, id = Guid.NewGuid(), events = new[] { new { kind = "unknown" } } })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await rider.PostAsJsonAsync(endpoint, batch)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await rider.PostAsJsonAsync(endpoint, batch)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await rider.GetAsync(endpoint)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await other.PostAsJsonAsync(endpoint, batch)).StatusCode);
        using var content = new StringContent(ActivityRules.Write(recording), Encoding.UTF8, "application/json");
        (await rider.PostAsync($"{route}/sync", content)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync(endpoint)).StatusCode);
        var document = await rider.GetFromJsonAsync<JsonElement>(endpoint);
        Assert.Equal("056400", Assert.Single(document.GetProperty("events").EnumerateArray()).GetProperty("packetHex").GetString());
        var build = Assert.Single(document.GetProperty("builds").EnumerateArray());
        Assert.Equal(TestFrontendBuildId, build.GetProperty("frontendBuildId").GetString());
        Assert.Equal(ApplicationBuild.BuildId, build.GetProperty("backendBuildId").GetString());
        using var disabled = await Post(rider, "profile", new SaveProfileRequest(savedProfile.Revision, false,
            profile with { BluetoothDebugEnabled = false }));
        disabled.EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Forbidden,
            (await rider.PostAsJsonAsync(endpoint, batch with { id = Guid.NewGuid() })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await rider.GetAsync(endpoint)).StatusCode);
    }

    private const string TestFrontendBuildId = "0.1.0-alpha.1-0123456789abcdef0123456789abcdef01234567";

    [Fact]
    public async Task Connection_diagnostics_match_activities_after_sync_only_for_the_reporting_account()
    {
        const string endpoint = "/api/v1/account/connection-diagnostics";
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var other = factory.CreateClient();
        async Task<string> SignIn(HttpClient client)
        {
            using var registration = await Post(client, "register", new Credentials(NewEmail(), Password));
            registration.EnsureSuccessStatusCode();
            var userId = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
            client.DefaultRequestHeaders.Add("X-CoreGrind-Owner", userId);
            await SetCsrf(client);
            return userId;
        }

        var riderId = await SignIn(rider);
        var otherId = await SignIn(other);
        var fixture = ActivityFitTests.Recording(true);
        var recording = fixture with { OwnerId = riderId, Snapshot = fixture.Snapshot with { OwnerId = riderId } };
        var batch = new { events = new[] { new
        {
            kind = "linkLost", eventId = Guid.NewGuid(), occurredAtUtc = DateTimeOffset.UtcNow, sessionId = recording.Id,
        } } };
        using var reported = await rider.PostAsJsonAsync(endpoint, batch);
        using var otherReported = await other.PostAsJsonAsync(endpoint, batch);
        Assert.Equal(HttpStatusCode.NoContent, reported.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, otherReported.StatusCode);

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var diagnostics = db.ConnectionDiagnostics.Where(entry => entry.SessionId == recording.Id);
        Assert.Equal(new[] { riderId, otherId }.Order(), (await diagnostics.Select(entry => entry.UserId).ToListAsync()).Order());
        var linkedUsers = from diagnostic in diagnostics
                          join activity in db.Activities
                              on new { diagnostic.UserId, diagnostic.SessionId }
                              equals new { UserId = (string?)activity.UserId, SessionId = (Guid?)activity.Id }
                          select diagnostic.UserId;
        Assert.Empty(await linkedUsers.ToListAsync());

        using var content = new StringContent(ActivityRules.Write(recording), Encoding.UTF8, "application/json");
        using var synced = await rider.PostAsync($"/api/v1/activities/{recording.Id}/sync", content);
        synced.EnsureSuccessStatusCode();
        Assert.Equal(riderId, Assert.Single(await linkedUsers.ToListAsync()));
    }

    [Fact]
    public async Task Repeated_activity_sync_checks_fit_length_without_selecting_recording_or_file()
    {
        var sql = new ActivitySelectCapture();
        using var root = database.CreateFactory();
        using var factory = root.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            services.AddDbContext<AccountDbContext>(options => options.AddInterceptors(sql))));
        using var rider = factory.CreateClient();
        using var registration = await Post(rider, "register", new Credentials(NewEmail(), Password));
        registration.EnsureSuccessStatusCode();
        var owner = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        rider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
        await SetCsrf(rider);

        var fixture = ActivityFitTests.Recording(true);
        var recording = fixture with { OwnerId = owner, Snapshot = fixture.Snapshot with { OwnerId = owner } };
        var body = JsonSerializer.Deserialize<JsonElement>(ActivityRules.Write(recording));
        using (var first = await rider.PostAsJsonAsync($"/api/v1/activities/{recording.Id}/sync", body))
            Assert.Equal(HttpStatusCode.OK, first.StatusCode);

        sql.Clear();
        using var retry = await rider.PostAsJsonAsync($"/api/v1/activities/{recording.Id}/sync", body);
        Assert.Equal(HttpStatusCode.OK, retry.StatusCode);
        var activitySelects = sql.Commands.Where(command => command.Contains("length(", StringComparison.OrdinalIgnoreCase)).ToArray();
        Assert.NotEmpty(activitySelects);
        Assert.All(activitySelects, command =>
        {
            Assert.DoesNotContain("recording", command, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("fit_file", command.Replace("length(a.fit_file)", "", StringComparison.OrdinalIgnoreCase),
                StringComparison.OrdinalIgnoreCase);
        });
    }

    [Fact]
    public async Task Connection_diagnostics_migration_preserves_existing_rows_without_links()
    {
        await using var legacyDb = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await legacyDb.StartAsync();
        using var factory = database.CreateFactory(legacyDb.GetConnectionString());
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        await db.GetService<IMigrator>().MigrateAsync("20261203184600_BackfillExistingRiderFtp");
        var id = Guid.NewGuid();
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO connection_diagnostics (id, kind, occurred_at_utc, received_at_utc)
            VALUES ({id}, 'linkLost', now(), now())
            """);

        await db.Database.MigrateAsync();

        var legacy = await db.ConnectionDiagnostics.SingleAsync(entry => entry.Id == id);
        Assert.Equal("linkLost", legacy.Kind);
        Assert.Null(legacy.UserId);
        Assert.Null(legacy.SessionId);
        Assert.Null(legacy.BrowserFamily);
        Assert.Null(legacy.BrowserMajorVersion);
        Assert.Null(legacy.OperatingSystem);
    }

    [Fact]
    public async Task Connection_diagnostics_store_overlapping_batches_once_per_event_and_survive_a_new_host()
    {
        const string endpoint = "/api/v1/account/connection-diagnostics";
        var occurredAtUtc = DateTimeOffset.FromUnixTimeMilliseconds(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        var first = new { eventId = Guid.NewGuid(), kind = "ftmsRejected", occurredAtUtc, opcode = 5, result = 4 };
        var second = first with { eventId = Guid.NewGuid(), result = 5 };
        var third = first with { eventId = Guid.NewGuid(), opcode = 7 };
        using (var factory = database.CreateFactory())
        using (var rider = factory.CreateClient())
        {
            using var registration = await Post(rider, "register", new Credentials(NewEmail(), Password));
            registration.EnsureSuccessStatusCode();
            var owner = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
            rider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
            await SetCsrf(rider);
            var uploads = await Task.WhenAll(
                rider.PostAsJsonAsync(endpoint, new { events = new[] { first, second } }),
                rider.PostAsJsonAsync(endpoint, new { events = new[] { second, third } }));
            foreach (var upload in uploads)
            {
                using (upload)
                    Assert.Equal(HttpStatusCode.NoContent, upload.StatusCode);
            }
        }

        using var restarted = database.CreateFactory();
        await using var scope = restarted.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var saved = await db.ConnectionDiagnostics.Where(entry => entry.OccurredAtUtc == occurredAtUtc)
            .OrderBy(entry => entry.Opcode).ThenBy(entry => entry.ResultCode).ToListAsync();
        Assert.Equal(new[] { (5, 4), (5, 5), (7, 4) },
            saved.Select(entry => (entry.Opcode!.Value, entry.ResultCode!.Value)));
    }

    [Fact]
    public async Task Workout_defaults_follow_the_account_and_survive_older_profile_requests()
    {
        const string endpoint = "/api/v1/account/profile";
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var secondBrowser = factory.CreateClient();
        using var otherRider = factory.CreateClient();
        var credentials = new Credentials(NewEmail(), Password);
        var basicProfile = new ProfileValues { FirstName = "Test", LastName = "Rider", CountryCode = "SE", FtpWatts = 200, FtpStatus = "estimated" };
        using var registration = await Post(rider, "register", credentials);
        using var otherRegistration = await Post(otherRider, "register", new Credentials(NewEmail(), Password));
        using var completed = await Post(rider, "profile", new SaveProfileRequest(0, true, basicProfile));
        using var otherCompleted = await Post(otherRider, "profile", new SaveProfileRequest(0, true, basicProfile));
        completed.EnsureSuccessStatusCode();
        otherCompleted.EnsureSuccessStatusCode();

        using var saved = await Post(rider, "profile", new SaveProfileRequest(1, false,
            basicProfile with
            {
                ErgForTargets = false, AutoPause = true, ShowCheerAnimation = false, IntervalChangeSounds = false,
                WorkoutMessageSize = "large", WorkoutMetricSize = "medium", ErgOffsetSeconds = -2,
            }));
        saved.EnsureSuccessStatusCode();
        using var signedIn = await Post(secondBrowser, "login", credentials);
        signedIn.EnsureSuccessStatusCode();
        var loaded = (await secondBrowser.GetFromJsonAsync<ProfileResponse>(endpoint))!;
        Assert.False(loaded.Values.ErgForTargets);
        Assert.True(loaded.Values.AutoPause);
        Assert.False(loaded.Values.ShowCheerAnimation);
        Assert.False(loaded.Values.IntervalChangeSounds);
        Assert.Equal("large", loaded.Values.WorkoutMessageSize);
        Assert.Equal("medium", loaded.Values.WorkoutMetricSize);
        Assert.Equal(-2, loaded.Values.ErgOffsetSeconds);
        var other = (await otherRider.GetFromJsonAsync<ProfileResponse>(endpoint))!;
        Assert.True(other.Values.ErgForTargets);
        Assert.False(other.Values.AutoPause);
        Assert.True(other.Values.ShowCheerAnimation);
        Assert.True(other.Values.IntervalChangeSounds);
        Assert.Equal("medium", other.Values.WorkoutMessageSize);
        Assert.Equal("small", other.Values.WorkoutMetricSize);
        Assert.Equal(0, other.Values.ErgOffsetSeconds);

        using var stale = await Post(rider, "profile", new SaveProfileRequest(1, false, basicProfile));
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        using var compatibleSave = await Post(secondBrowser, "profile", new SaveProfileRequest(loaded.Revision, false,
            basicProfile with { DisplayName = "Test" }));
        compatibleSave.EnsureSuccessStatusCode();
        var updated = (await compatibleSave.Content.ReadFromJsonAsync<ProfileResponse>())!;
        Assert.False(updated.Values.ErgForTargets);
        Assert.True(updated.Values.AutoPause);
        Assert.False(updated.Values.ShowCheerAnimation);
        Assert.False(updated.Values.IntervalChangeSounds);
        Assert.Equal("large", updated.Values.WorkoutMessageSize);
        Assert.Equal("medium", updated.Values.WorkoutMetricSize);
        Assert.Equal(-2, updated.Values.ErgOffsetSeconds);

        using var unsupportedSize = await Post(rider, "profile", new SaveProfileRequest(updated.Revision, false,
            basicProfile with { WorkoutMessageSize = "huge" }));
        Assert.Equal(HttpStatusCode.BadRequest, unsupportedSize.StatusCode);
        using var unsupportedMetricSize = await Post(rider, "profile", new SaveProfileRequest(updated.Revision, false,
            basicProfile with { WorkoutMetricSize = "huge" }));
        Assert.Equal(HttpStatusCode.BadRequest, unsupportedMetricSize.StatusCode);
        foreach (var offset in new[] { 1, 2, -3 })
        {
            using var unsupportedOffset = await Post(rider, "profile", new SaveProfileRequest(updated.Revision, false,
                basicProfile with { ErgOffsetSeconds = offset }));
            Assert.Equal(HttpStatusCode.BadRequest, unsupportedOffset.StatusCode);
        }
    }

    [Fact]
    public async Task Sex_and_birth_year_are_optional_and_can_be_cleared()
    {
        const string endpoint = "/api/v1/account/profile";
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var basicProfile = new ProfileValues { FirstName = "Test", LastName = "Rider", CountryCode = "SE", FtpWatts = 200, FtpStatus = "estimated" };
        using var registration = await Post(rider, "register", new Credentials(NewEmail(), Password));
        registration.EnsureSuccessStatusCode();
        using var completed = await Post(rider, "profile", new SaveProfileRequest(0, true, basicProfile));
        completed.EnsureSuccessStatusCode();
        var unset = (await rider.GetFromJsonAsync<ProfileResponse>(endpoint))!;
        Assert.Null(unset.Values.Sex);
        Assert.Null(unset.Values.BirthYear);

        using var saved = await Post(rider, "profile", new SaveProfileRequest(unset.Revision, false,
            basicProfile with { Sex = "female", BirthYear = 1984 }));
        saved.EnsureSuccessStatusCode();
        var loaded = (await rider.GetFromJsonAsync<ProfileResponse>(endpoint))!;
        Assert.Equal("female", loaded.Values.Sex);
        Assert.Equal(1984, loaded.Values.BirthYear);

        using var cleared = await Post(rider, "profile", new SaveProfileRequest(loaded.Revision, false, basicProfile));
        cleared.EnsureSuccessStatusCode();
        var after = (await cleared.Content.ReadFromJsonAsync<ProfileResponse>())!;
        Assert.Null(after.Values.Sex);
        Assert.Null(after.Values.BirthYear);

        foreach (var invalid in new[]
                 {
                     basicProfile with { Sex = "other" }, basicProfile with { Sex = "Male" },
                     basicProfile with { BirthYear = 1899 }, basicProfile with { BirthYear = DateTimeOffset.UtcNow.Year + 1 },
                 })
        {
            using var rejected = await Post(rider, "profile", new SaveProfileRequest(after.Revision, false, invalid));
            Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);
        }
    }

    [Fact]
    public async Task Workout_browse_filters_and_sorts_full_collections_before_pagination()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var registration = await Post(rider, "register", new Credentials(NewEmail(), Password));
        registration.EnsureSuccessStatusCode();
        var owner = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        var prefix = $"Browse {Guid.NewGuid():N}";
        var rows = Enumerable.Range(0, 240).Select(i =>
        {
            var name = $"{prefix} {i:D3}";
            var duration = 1800 + i % 60 * 60;
            var intensity = 0.55 + i % 5 * 0.1;
            var unavailable = i == 239;
            var document = new WorkoutDocument
            {
                SchemaVersion = 2, DocumentType = "workout", Sport = "cycling", Name = name,
                Tags = [i % 3 == 0 ? "Browse endurance" : "Browse tempo"], BlockDefinitions = [],
                Sequence = [new WorkoutStep { Id = Guid.NewGuid().ToString(), Name = "Steady", Type = unavailable ? "freeRide" : "steady", DurationSeconds = duration,
                    Power = unavailable ? null : new("ftp", Target: intensity) }],
            };
            return new LibraryEntry
            {
                UserId = owner, Name = name, NormalizedName = WorkoutRules.NormalizeName(name),
                DefinitionJson = WorkoutJson.Write(document), DurationSeconds = duration,
                CreatedAtUtc = DateTimeOffset.UtcNow, UpdatedAtUtc = DateTimeOffset.UtcNow,
            };
        }).ToArray();
        SharedWorkout[] publications;
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            db.RiderProfiles.Add(new RiderProfile { UserId = owner, Values = new() { DisplayName = prefix, FtpWatts = 200 } });
            db.LibraryEntries.AddRange(rows);
            publications = rows.Select(row => new SharedWorkout
            {
                OriginalId = row.Id, PublicationId = Guid.CreateVersion7(),
                Name = row.Name, NormalizedName = row.NormalizedName,
                DefinitionJson = row.DefinitionJson, DurationSeconds = row.DurationSeconds,
                PublishedAtUtc = DateTimeOffset.UtcNow,
            }).ToArray();
            db.SharedWorkouts.AddRange(publications);
            await db.SaveChangesAsync();
        }

        const int offset = 40;
        var q = $"q={Uri.EscapeDataString(prefix.ToLowerInvariant())}&tag=Browse%20tempo&minSeconds=3600&maxSeconds=5400&sort=durationDesc&offset={offset}";
        var personal = await rider.GetFromJsonAsync<JsonElement>("/api/v1/library/?kind=workout&" + q);
        var community = await rider.GetFromJsonAsync<JsonElement>("/api/v1/library/community?" + q);
        var expected = publications.Where((w, index) => index % 3 != 0 && w.DurationSeconds >= 3600 && w.DurationSeconds < 5400).ToArray();
        Assert.Equal(80, expected.Length);
        Assert.Equal(expected.Length, personal.GetProperty("total").GetInt32());
        Assert.Equal(expected.Length, community.GetProperty("total").GetInt32());
        Assert.Equal(expected.OrderByDescending(w => w.DurationSeconds).ThenBy(w => w.OriginalId).Skip(offset).Take(20).Select(w => w.Name),
            personal.GetProperty("items").EnumerateArray().Select(w => w.GetProperty("name").GetString()));
        Assert.Equal(expected.OrderByDescending(w => w.DurationSeconds).ThenBy(w => w.PublicationId).Skip(offset).Take(20).Select(w => w.Name),
            community.GetProperty("items").EnumerateArray().Select(w => w.GetProperty("name").GetString()));

        var metricQuery = q.Replace("sort=durationDesc", "sort=tssDesc", StringComparison.Ordinal);
        var personalTss = await rider.GetFromJsonAsync<JsonElement>("/api/v1/library/?kind=workout&" + metricQuery);
        var communityTss = await rider.GetFromJsonAsync<JsonElement>("/api/v1/library/community?" + metricQuery);
        var personalTssAsc = await rider.GetFromJsonAsync<JsonElement>("/api/v1/library/?kind=workout&" + metricQuery.Replace("tssDesc", "tssAsc", StringComparison.Ordinal));
        var personalIfAsc = await rider.GetFromJsonAsync<JsonElement>("/api/v1/library/?kind=workout&" + metricQuery.Replace("tssDesc", "ifAsc", StringComparison.Ordinal));
        var personalIfDesc = await rider.GetFromJsonAsync<JsonElement>("/api/v1/library/?kind=workout&" + metricQuery.Replace("tssDesc", "ifDesc", StringComparison.Ordinal));
        double If(SharedWorkout row) => 0.55 + int.Parse(row.Name[^3..], System.Globalization.CultureInfo.InvariantCulture) % 5 * 0.1;
        double? Tss(SharedWorkout row) => row.Name.EndsWith("239", StringComparison.Ordinal)
            ? null : row.DurationSeconds / 3600 * Math.Pow(If(row), 2) * 100;
        var tssDescOrder = expected.OrderBy(row => Tss(row) is null).ThenByDescending(row => Tss(row)).ThenBy(row => row.OriginalId);
        Assert.Equal(tssDescOrder.Skip(offset).Take(20).Select(w => w.Name),
            personalTss.GetProperty("items").EnumerateArray().Select(w => w.GetProperty("name").GetString()));
        Assert.Equal(expected.OrderBy(row => Tss(row) is null).ThenByDescending(row => Tss(row)).ThenBy(row => row.PublicationId).Skip(offset).Take(20).Select(w => w.Name),
            communityTss.GetProperty("items").EnumerateArray().Select(w => w.GetProperty("name").GetString()));
        Assert.Equal(expected.OrderBy(row => Tss(row) is null).ThenBy(row => Tss(row)).ThenBy(row => row.OriginalId).Skip(offset).Take(20).Select(w => w.Name),
            personalTssAsc.GetProperty("items").EnumerateArray().Select(w => w.GetProperty("name").GetString()));
        Assert.Equal(expected.OrderBy(row => row.Name.EndsWith("239", StringComparison.Ordinal)).ThenBy(row => If(row)).ThenBy(row => row.OriginalId).Skip(offset).Take(20).Select(w => w.Name),
            personalIfAsc.GetProperty("items").EnumerateArray().Select(w => w.GetProperty("name").GetString()));
        Assert.Equal(expected.OrderBy(row => row.Name.EndsWith("239", StringComparison.Ordinal)).ThenByDescending(row => If(row)).ThenBy(row => row.OriginalId).Skip(offset).Take(20).Select(w => w.Name),
            personalIfDesc.GetProperty("items").EnumerateArray().Select(w => w.GetProperty("name").GetString()));
        Assert.NotEqual(personalIfAsc.GetProperty("items")[0].GetProperty("name").GetString(), personalIfDesc.GetProperty("items")[0].GetProperty("name").GetString());
        Assert.True(personalTss.GetProperty("items").EnumerateArray().All(row => row.TryGetProperty("publicationId", out var publication) && publication.ValueKind == JsonValueKind.String));
    }

    [Fact]
    public async Task Avatar_upload_replacement_and_removal_are_owned_and_independent_of_profile_revision()
    {
        const string endpoint = "/api/v1/account/profile/avatar";
        const int cropBytes = 256 * 256 * 4;
        using var factory = database.CreateFactory();
        using var owner = factory.CreateClient();
        using var other = factory.CreateClient();
        using var anonymous = factory.CreateClient();
        using var registration = await Post(owner, "register", new Credentials(NewEmail(), Password));
        using var otherRegistration = await Post(other, "register", new Credentials(NewEmail(), Password));
        var ownerId = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        var otherId = (await otherRegistration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        owner.DefaultRequestHeaders.Add("X-CoreGrind-Owner", ownerId);
        using var unauthorized = await anonymous.GetAsync(endpoint);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthorized.StatusCode);

        async Task<HttpResponseMessage> Upload(int size, string mediaType = "application/octet-stream")
        {
            using var body = new ByteArrayContent(new byte[size]);
            body.Headers.ContentType = new(mediaType);
            return await owner.PostAsync(endpoint, body);
        }

        await SetCsrf(owner);
        using var incomplete = await Upload(cropBytes);
        Assert.Equal(HttpStatusCode.BadRequest, incomplete.StatusCode);
        var values = new ProfileValues { FirstName = "Test", LastName = "Rider", CountryCode = "SE", FtpWatts = 200, FtpStatus = "estimated" };
        using var completed = await Post(owner, "profile", new SaveProfileRequest(0, true, values));
        Assert.Equal(HttpStatusCode.OK, completed.StatusCode);
        owner.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        using var noCsrf = await Upload(cropBytes);
        Assert.Equal(HttpStatusCode.BadRequest, noCsrf.StatusCode);
        await SetCsrf(owner);
        using var invalidType = await Upload(cropBytes, "image/svg+xml");
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, invalidType.StatusCode);
        using var shortCrop = await Upload(cropBytes - 1);
        Assert.Equal(HttpStatusCode.BadRequest, shortCrop.StatusCode);
        using var oversized = await Upload(cropBytes + 1);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, oversized.StatusCode);

        using var uploaded = await Upload(cropBytes);
        Assert.Equal(HttpStatusCode.OK, uploaded.StatusCode);
        var url = (await uploaded.Content.ReadFromJsonAsync<AvatarMetadata>())!.AvatarUrl!;
        Assert.Equal(url, (await owner.GetFromJsonAsync<AvatarMetadata>(endpoint))!.AvatarUrl);
        owner.DefaultRequestHeaders.Remove("X-CoreGrind-Owner");
        using (var missingUpload = await Upload(cropBytes))
            Assert.Equal(HttpStatusCode.Conflict, missingUpload.StatusCode);
        using (var missingRemoval = await owner.DeleteAsync(endpoint))
            Assert.Equal(HttpStatusCode.Conflict, missingRemoval.StatusCode);
        Assert.Equal(url, (await owner.GetFromJsonAsync<AvatarMetadata>(endpoint))!.AvatarUrl);
        owner.DefaultRequestHeaders.Add("X-CoreGrind-Owner", ownerId);
        using var image = await owner.GetAsync(url);
        Assert.Equal(HttpStatusCode.OK, image.StatusCode);
        Assert.Equal("image/png", image.Content.Headers.ContentType?.MediaType);
        Assert.True(image.Headers.CacheControl?.NoStore);
        Assert.Equal("nosniff", Assert.Single(image.Headers.GetValues("X-Content-Type-Options")));
        var png = await image.Content.ReadAsByteArrayAsync();
        Assert.Equal(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }, png[..8]);
        using var forbiddenImage = await other.GetAsync(url);
        Assert.Equal(HttpStatusCode.NotFound, forbiddenImage.StatusCode);
        Assert.Null((await other.GetFromJsonAsync<AvatarMetadata>(endpoint))!.AvatarUrl);

        using var replaced = await Upload(cropBytes);
        Assert.Equal(HttpStatusCode.OK, replaced.StatusCode);
        var replacementUrl = (await replaced.Content.ReadFromJsonAsync<AvatarMetadata>())!.AvatarUrl!;
        Assert.NotEqual(url, replacementUrl);
        using var staleImage = await owner.GetAsync(url);
        Assert.Equal(HttpStatusCode.NotFound, staleImage.StatusCode);
        using var preferences = await Post(owner, "profile", new SaveProfileRequest(1, false, values with { DisplayName = "Rider" }));
        Assert.Equal(HttpStatusCode.OK, preferences.StatusCode);
        Assert.Equal(replacementUrl, (await owner.GetFromJsonAsync<AvatarMetadata>(endpoint))!.AvatarUrl);

        owner.DefaultRequestHeaders.Remove("X-CoreGrind-Owner");
        owner.DefaultRequestHeaders.Add("X-CoreGrind-Owner", otherId);
        using var staleUpload = await Upload(cropBytes);
        Assert.Equal(HttpStatusCode.Conflict, staleUpload.StatusCode);
        using var staleRemoval = await owner.DeleteAsync(endpoint);
        Assert.Equal(HttpStatusCode.Conflict, staleRemoval.StatusCode);
        Assert.Equal(replacementUrl, (await owner.GetFromJsonAsync<AvatarMetadata>(endpoint))!.AvatarUrl);

        owner.DefaultRequestHeaders.Remove("X-CoreGrind-Owner");
        owner.DefaultRequestHeaders.Add("X-CoreGrind-Owner", ownerId);
        using var removed = await owner.DeleteAsync(endpoint);
        Assert.Equal(HttpStatusCode.OK, removed.StatusCode);
        using var missingImage = await owner.GetAsync(replacementUrl);
        Assert.Equal(HttpStatusCode.NotFound, missingImage.StatusCode);
        Assert.Null((await owner.GetFromJsonAsync<AvatarMetadata>(endpoint))!.AvatarUrl);
    }

    private sealed record AvatarMetadata(string? AvatarUrl);

    [Fact]
    public async Task Free_ride_sync_lists_measured_power_and_provides_a_downloadable_fit()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        using var registration = await Post(client, "register", new Credentials(NewEmail(), Password));
        var ownerId = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        var fixture = ActivityFitTests.Recording(true);
        var telemetry = fixture.Telemetry!;
        var recording = fixture with
        {
            OwnerId = ownerId,
            Name = "Free ride",
            Snapshot = fixture.Snapshot with { OwnerId = ownerId, Workout = null },
            Telemetry = telemetry with
            {
                Sources = [telemetry.Sources[0] with { Metrics = ["speedMetersPerSecond", "powerWatts"] }],
                Samples = telemetry.Samples.Select(sample => sample with { PowerWatts = 150 }).ToArray()
            }
        };
        var path = $"/api/v1/activities/{recording.Id}";
        await SetCsrf(client);
        client.DefaultRequestHeaders.Add("X-CoreGrind-Owner", ownerId);
        var json = ActivityRules.Write(recording);
        for (var attempt = 0; attempt < 2; attempt++)
        {
            using var content = new StringContent(json, Encoding.UTF8, "application/json");
            using var response = await client.PostAsync($"{path}/sync", content);
            response.EnsureSuccessStatusCode();
            var acknowledgement = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.True(acknowledgement.GetProperty("fitReady").GetBoolean());
            Assert.Equal(1, acknowledgement.GetProperty("revision").GetInt64());
        }

        var list = await client.GetFromJsonAsync<JsonElement>("/api/v1/activities/");
        var row = Assert.Single(list.GetProperty("items").EnumerateArray());
        Assert.Equal(JsonValueKind.Null, row.GetProperty("profileSnapshot").ValueKind);
        Assert.Equal(150, row.GetProperty("averagePowerWatts").GetDouble());
        Assert.Equal(2, row.GetProperty("powerTrace").GetArrayLength());
        var detail = await client.GetFromJsonAsync<JsonElement>(path);
        Assert.Equal(JsonValueKind.Null, detail.GetProperty("record").GetProperty("snapshot").GetProperty("workout").ValueKind);
        using var fit = new MemoryStream(await client.GetByteArrayAsync($"{path}/fit"));
        Assert.True(new Dynastream.Fit.Decode().CheckIntegrity(fit));
    }

    [Fact]
    public async Task Activity_list_has_bounded_power_previews_and_only_returns_the_signed_in_owners_rows()
    {
        using var factory = database.CreateFactory();
        using var owner = factory.CreateClient();
        using var other = factory.CreateClient();
        using var registration = await Post(owner, "register", new Credentials(NewEmail(), Password));
        using var otherRegistration = await Post(other, "register", new Credentials(NewEmail(), Password));
        var ownerId = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        var recording = ActivityFitTests.Recording(false);
        var savedSnapshot = recording.Snapshot;
        var snapshot = savedSnapshot with
        {
            OwnerId = ownerId, FtpWatts = 240, IntensityPercent = 110,
            Events = [savedSnapshot.Events[0], new("intensity", 5, savedSnapshot.StartedAtUtc!.Value.AddSeconds(5), IntensityPercent: 110), savedSnapshot.Events[^1]],
        };
        var start = snapshot.StartedAtUtc!.Value;
        var samples = Enumerable.Range(0, 240).Select(index => new ActivitySample
        {
            SourceId = "power", ContinuityId = "test-run", ActiveSeconds = index / 10.0,
            ObservedAtUtc = start.AddSeconds(index / 10.0), PowerWatts = index == 0 ? 0 : 200,
            HeartRateBpm = null, CadenceRpm = null
        }).ToArray();
        recording = recording with
        {
            OwnerId = ownerId, Snapshot = snapshot,
            Telemetry = new(1, [new("power", "Test power", "virtual", ["powerWatts"])], [], samples)
        };
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            db.Activities.Add(new()
            {
                Id = recording.Id, UserId = ownerId, Name = recording.Name, Notes = "",
                UploadHash = ActivityRules.UploadHash(recording), RecordingJson = ActivityRules.Write(recording),
                FitFile = [1], StartedAtUtc = start, EndedAtUtc = snapshot.EndedAtUtc!.Value, SavedAtUtc = snapshot.EndedAtUtc.Value,
                ActiveSeconds = snapshot.ActiveSeconds, Status = snapshot.Status, SensorData = "Virtual sensor data",
            });
            await db.SaveChangesAsync();
        }

        var list = await owner.GetFromJsonAsync<JsonElement>("/api/v1/activities/");
        var row = Assert.Single(list.GetProperty("items").EnumerateArray());
        var points = row.GetProperty("powerTrace").EnumerateArray().ToArray();
        Assert.InRange(points.Length, 2, 120);
        Assert.Equal(0, points[0].GetProperty("powerWatts").GetDouble());
        Assert.Equal(23.9, points[^1].GetProperty("activeSeconds").GetDouble());
        Assert.Equal(5, row.GetProperty("distanceMeters").GetDouble());
        Assert.Equal(200 - 100.0 / 239, row.GetProperty("averagePowerWatts").GetDouble(), 9);
        var profile = row.GetProperty("profileSnapshot");
        Assert.Equal(240, profile.GetProperty("ftpWatts").GetDouble());
        var change = Assert.Single(profile.GetProperty("events").EnumerateArray());
        Assert.Equal(110, change.GetProperty("intensityPercent").GetInt32());
        var step = Assert.Single(profile.GetProperty("workout").GetProperty("sequence").EnumerateArray());
        Assert.False(step.GetProperty("power").TryGetProperty("minimum", out _));
        Assert.False(row.TryGetProperty("recordingJson", out _));
        var otherList = await other.GetFromJsonAsync<JsonElement>("/api/v1/activities/");
        Assert.Empty(otherList.GetProperty("items").EnumerateArray());
    }

    [Fact]
    public async Task Recent_workouts_returns_three_distinct_available_plans_ordered_by_ride_end()
    {
        const string path = "/api/v1/library/recent-workouts";
        using var factory = database.CreateFactory();
        using var owner = factory.CreateClient();
        using var other = factory.CreateClient();
        using var anonymous = factory.CreateClient();
        using var registration = await Post(owner, "register", new Credentials(NewEmail(), Password));
        using var otherRegistration = await Post(other, "register", new Credentials(NewEmail(), Password));
        var ownerId = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        var otherId = (await otherRegistration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        var now = DateTimeOffset.UtcNow;

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            var latest = Entry(ownerId, "Latest", 4);
            var second = Entry(ownerId, "Second", 3);
            var third = Entry(ownerId, "Third", 2);
            var older = Entry(ownerId, "Older", 1);
            var unused = Entry(ownerId, "Unused", 0);
            var deleted = Entry(ownerId, "Deleted", 0, deleted: true);
            var block = Entry(ownerId, "Block", 0, kind: "block");
            var privateWorkout = Entry(otherId, "Private", 0);
            db.LibraryEntries.AddRange(latest, second, third, older, unused, deleted, block, privateWorkout);
            db.Activities.AddRange(
                Ride(ownerId, latest.Id, 1, status: "endedEarly"),
                Ride(ownerId, latest.Id, 2),
                Ride(ownerId, second.Id, 3),
                Ride(ownerId, third.Id, 4),
                Ride(ownerId, older.Id, 5),
                Ride(ownerId, unused.Id, 0, activeSeconds: 0),
                Ride(ownerId, deleted.Id, 0),
                Ride(ownerId, block.Id, 0),
                Ride(ownerId, null, 0),
                Ride(otherId, unused.Id, 0),
                Ride(otherId, privateWorkout.Id, 0));
            await db.SaveChangesAsync();
        }

        using var unauthorized = await anonymous.GetAsync(path);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthorized.StatusCode);
        Assert.Equal(["Latest", "Second", "Third"], await Names(owner));
        Assert.Equal(["Private"], await Names(other));

        async Task<string[]> Names(HttpClient client) =>
            (await client.GetFromJsonAsync<JsonElement[]>(path))!
                .Select(item => item.GetProperty("name").GetString()!).ToArray();

        LibraryEntry Entry(string userId, string name, int minutesAgo, string kind = "workout", bool deleted = false) => new()
        {
            UserId = userId, Name = name, NormalizedName = WorkoutRules.NormalizeName(name), Kind = kind,
            CreatedAtUtc = now.AddDays(-1), UpdatedAtUtc = now.AddMinutes(-minutesAgo),
            DeletedAtUtc = deleted ? now : null,
            DefinitionJson = WorkoutJson.Write(new WorkoutDocument { Name = name, DocumentType = kind }),
        };

        ActivityEntry Ride(string userId, Guid? workoutId, int minutesAgo, string status = "completed", double activeSeconds = 20)
        {
            var id = Guid.NewGuid();
            var end = now.AddMinutes(-minutesAgo);
            var fixture = ActivityFitTests.Recording(false);
            var snapshot = fixture.Snapshot with
            {
                Id = id, OwnerId = userId, WorkoutId = workoutId, WorkoutRevision = workoutId is null ? null : 1,
                Workout = workoutId is null ? null : fixture.Snapshot.Workout, Status = status,
                StartedAtUtc = end.AddSeconds(-activeSeconds), EndedAtUtc = end, ActiveSeconds = activeSeconds,
            };
            return new()
            {
                Id = id, UserId = userId, Name = fixture.Name, UploadHash = "fixture",
                RecordingJson = ActivityRules.Write(fixture with { Id = id, OwnerId = userId, Snapshot = snapshot }),
                FitFile = [1], StartedAtUtc = snapshot.StartedAtUtc.Value, EndedAtUtc = end, SavedAtUtc = now,
                ActiveSeconds = activeSeconds, Status = status,
            };
        }
    }

    [Fact]
    public async Task Workout_tag_filter_is_owner_scoped_and_combines_with_name_and_pagination()
    {
        using var factory = database.CreateFactory();
        using var first = factory.CreateClient();
        using var second = factory.CreateClient();
        using var firstRegistration = await Post(first, "register", new Credentials(NewEmail(), Password));
        using var secondRegistration = await Post(second, "register", new Credentials(NewEmail(), Password));
        var firstOwner = (await firstRegistration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        var secondOwner = (await secondRegistration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            db.LibraryEntries.AddRange(
                Entry(firstOwner, "Alpha Tempo", ["Tempo", "Tempo", "Café & Endurance"]),
                Entry(firstOwner, "Beta Tempo", ["Tempo"]),
                Entry(firstOwner, "Gamma Tempo", ["tempo"]),
                Entry(firstOwner, "No tags", null),
                Entry(firstOwner, "Deleted Tempo", ["Tempo", "Deleted only"], deleted: true),
                Entry(firstOwner, "Block Tempo", ["Tempo", "Block only"], kind: "block"),
                Entry(secondOwner, "Private Tempo", ["Tempo", "Other account"]));
            await db.SaveChangesAsync();
        }

        var tags = await first.GetFromJsonAsync<string[]>("/api/v1/library/tags");
        Assert.NotNull(tags);
        Assert.Equal(["Café & Endurance", "Tempo", "tempo"], tags);
        var filtered = await first.GetFromJsonAsync<JsonElement>("/api/v1/library/?kind=workout&tag=Tempo&offset=1");
        Assert.Equal(2, filtered.GetProperty("total").GetInt32());
        Assert.Equal("Beta Tempo", Assert.Single(filtered.GetProperty("items").EnumerateArray()).GetProperty("name").GetString());
        var searched = await first.GetFromJsonAsync<JsonElement>("/api/v1/library/?kind=workout&tag=Tempo&q=alpha");
        Assert.Equal("Alpha Tempo", Assert.Single(searched.GetProperty("items").EnumerateArray()).GetProperty("name").GetString());
        var escaped = await first.GetFromJsonAsync<JsonElement>("/api/v1/library/?kind=workout&tag=" + Uri.EscapeDataString("Café & Endurance"));
        Assert.Single(escaped.GetProperty("items").EnumerateArray());
        using var invalid = await first.GetAsync("/api/v1/library/?kind=block&tag=Tempo");
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);

        static LibraryEntry Entry(string owner, string name, string[]? tags, string kind = "workout", bool deleted = false) => new()
        {
            UserId = owner, Name = name, NormalizedName = WorkoutRules.NormalizeName(name), Kind = kind,
            CreatedAtUtc = DateTimeOffset.UtcNow, UpdatedAtUtc = DateTimeOffset.UtcNow,
            DeletedAtUtc = deleted ? DateTimeOffset.UtcNow : null,
            DefinitionJson = WorkoutJson.Write(new WorkoutDocument { Name = name, DocumentType = kind, Tags = tags }),
        };
    }

    [Fact]
    public async Task Import_hash_is_unique_per_owner_and_tags_survive_round_trip()
    {
        using var factory = database.CreateFactory();
        using var first = factory.CreateClient();
        using var second = factory.CreateClient();
        foreach (var client in new[] { first, second })
        {
            using var registration = await Post(client, "register", new Credentials(NewEmail(), Password));
            registration.EnsureSuccessStatusCode();
            var user = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!;
            client.DefaultRequestHeaders.Add("X-CoreGrind-Owner", user.Id);
            await SetCsrf(client);
        }

        const string savePath = "/api/v1/library/save";
        var hash = new string('a', 64);
        var duplicatePath = $"/api/v1/library/import-duplicate?hash={hash}";
        var document = new WorkoutDocument
        {
            SchemaVersion = 2, DocumentType = "workout", Sport = "cycling", Name = "Imported test workout",
            Tags = ["Tempo", "Café & Endurance"], BlockDefinitions = [],
            Sequence = [new WorkoutStep { Id = Guid.NewGuid().ToString(), Name = "Steady", Type = "steady", DurationSeconds = 90, Power = new("ftp", Target: 0.7) }],
        };

        using var newFile = await first.GetAsync(duplicatePath);
        Assert.Equal(HttpStatusCode.NoContent, newFile.StatusCode);
        var import = new { expectedRevision = 0, document, allocateName = true, importFileHash = hash };
        var saves = await Task.WhenAll(first.PostAsJsonAsync(savePath, import), first.PostAsJsonAsync(savePath, import));
        using var saved = Assert.Single(saves, response => response.StatusCode == HttpStatusCode.OK);
        using var conflict = Assert.Single(saves, response => response.StatusCode == HttpStatusCode.Conflict);
        Assert.Equal("duplicateImport", (await conflict.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        var item = await saved.Content.ReadFromJsonAsync<JsonElement>();
        var id = item.GetProperty("id").GetGuid();
        var itemPath = $"/api/v1/library/{id}";
        var savedWorkout = await first.GetFromJsonAsync<JsonElement>(itemPath);
        Assert.Equal(document.Tags, savedWorkout.GetProperty("document").GetProperty("tags").Deserialize<string[]>());

        using var invalidTags = await first.PostAsJsonAsync(savePath, new { id, expectedRevision = 1, document = document with { Tags = [" "] } });
        Assert.Equal(HttpStatusCode.BadRequest, invalidTags.StatusCode);
        using var edit = await first.PostAsJsonAsync(savePath, new { id, expectedRevision = 1, document = document with { Name = "Edited workout" } });
        edit.EnsureSuccessStatusCode();
        var edited = await first.GetFromJsonAsync<JsonElement>(itemPath);
        Assert.Equal(document.Tags, edited.GetProperty("document").GetProperty("tags").Deserialize<string[]>());
        using var deleted = await first.PostAsJsonAsync($"{itemPath}/delete", new { expectedRevision = 2 });
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        using var foundInRecycleBin = await first.GetAsync(duplicatePath);
        Assert.Equal(HttpStatusCode.Conflict, foundInRecycleBin.StatusCode);

        using var otherAccount = await second.GetAsync(duplicatePath);
        Assert.Equal(HttpStatusCode.NoContent, otherAccount.StatusCode);
        using var otherImport = await second.PostAsJsonAsync(savePath, import);
        Assert.Equal(HttpStatusCode.OK, otherImport.StatusCode);
        using var changedFile = await second.PostAsJsonAsync(savePath, import with { importFileHash = new string('b', 64) });
        Assert.Equal(HttpStatusCode.OK, changedFile.StatusCode);
    }

    [Theory]
    [InlineData("physical")]
    [InlineData("virtual")]
    public async Task Official_FTP_templates_are_seeded_read_only_and_score_owned_copies_once(string sourceKind)
    {
        var sql = new ActivitySelectCapture();
        var revisionBump = new ActivityRevisionBump();
        using var root = database.CreateFactory();
        using var factory = root.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            services.AddDbContext<AccountDbContext>(options => options.AddInterceptors(sql, revisionBump))));
        using var rider = factory.CreateClient();
        using var registration = await Post(rider, "register", new Credentials(NewEmail(), Password));
        registration.EnsureSuccessStatusCode();
        var owner = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        rider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
        var values = new ProfileValues
        {
            FirstName = "FTP", LastName = "Rider", CountryCode = "SE", FtpWatts = 250, FtpStatus = "estimated"
        };
        using var savedProfile = await Post(rider, "profile", new SaveProfileRequest(0, true, values));
        savedProfile.EnsureSuccessStatusCode();
        await SetCsrf(rider);

        const string library = "/api/v1/library";
        var results = await rider.GetFromJsonAsync<JsonElement>($"{library}/community?tag=FTP%20Test");
        Assert.Equal(3, results.GetProperty("total").GetInt32());
        var items = results.GetProperty("items").EnumerateArray().ToArray();
        Assert.All(items, item => Assert.True(item.GetProperty("readOnly").GetBoolean()));
        var ramp = items.Single(entry => entry.GetProperty("document").GetProperty("coreGrindFtpTest")
            .GetProperty("protocolId").GetString() == "ftp-ramp");
        Assert.True(ramp.GetProperty("document").GetProperty("disableIntensityChange").GetBoolean());
        var item = items.Single(entry => entry.GetProperty("name").GetString()!.EndsWith("ERG off"));
        var officialId = item.GetProperty("id").GetGuid();
        var revisionId = item.GetProperty("revisionId").GetGuid();
        var document = WorkoutJson.Read(item.GetProperty("document").GetRawText())!;
        using var forbiddenEdit = await rider.PostAsJsonAsync($"{library}/save", new { id = officialId, expectedRevision = 1, document });
        Assert.Equal(HttpStatusCode.NotFound, forbiddenEdit.StatusCode);

        using var untrusted = await rider.PostAsJsonAsync($"{library}/save",
            new { expectedRevision = 0, document = document with { Name = "Imported FTP marker" } });
        untrusted.EnsureSuccessStatusCode();
        Assert.False((await untrusted.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("document")
            .TryGetProperty("coreGrindFtpTest", out _));
        using var copied = await rider.PostAsJsonAsync($"{library}/community/{officialId}/copy", new { revisionId });
        Assert.Equal(HttpStatusCode.Created, copied.StatusCode);
        var copyId = (await copied.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        using var reused = await rider.PostAsJsonAsync($"{library}/community/{officialId}/copy", new { revisionId });
        Assert.Equal(HttpStatusCode.OK, reused.StatusCode);
        Assert.Equal(copyId, (await reused.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid());
        using var edited = await rider.PostAsJsonAsync($"{library}/save",
            new { id = copyId, expectedRevision = 1, document = document with { Description = "Personal notes" } });
        edited.EnsureSuccessStatusCode();
        Assert.True((await edited.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("document")
            .TryGetProperty("coreGrindFtpTest", out _));
        var changed = document.Sequence!.ToArray();
        changed[0] = changed[0] with { DurationSeconds = 1201 };
        using var changedCopy = await rider.PostAsJsonAsync($"{library}/save",
            new { id = copyId, expectedRevision = 2, document = document with { Sequence = changed } });
        changedCopy.EnsureSuccessStatusCode();
        Assert.False((await changedCopy.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("document")
            .TryGetProperty("coreGrindFtpTest", out _));

        var recording = ActivityFitTests.Recording(false);
        var id = recording.Id;
        var start = DateTimeOffset.UtcNow.AddMinutes(-70).ToUniversalTime();
        var end = start.AddSeconds(3965);
        recording = recording with
        {
            OwnerId = owner, Mode = "sensors", VirtualDistance = null,
            Snapshot = recording.Snapshot with
            {
                OwnerId = owner, Workout = document, WorkoutId = copyId, WorkoutRevision = 1, FtpWatts = 250,
                Status = "endedEarly", ActiveSeconds = 3965, PreparedAtUtc = start, StartedAtUtc = start,
                EndedAtUtc = end, UpdatedAtUtc = end, Events = [new("start", 0, start), new("endEarly", 3965, end)]
            },
            Telemetry = new(1, [new("power", "Test meter", sourceKind, ["powerWatts"])], [],
                Enumerable.Range(2759, 1203).Select(second => new ActivitySample
                {
                    SourceId = "power", ActiveSeconds = second, ObservedAtUtc = start.AddSeconds(second),
                    ContinuityId = "same", PowerWatts = 268, CadenceRpm = null, HeartRateBpm = null
                }).ToArray())
        };
        var activity = $"/api/v1/activities/{id}";
        for (var attempt = 0; attempt < 2; attempt++)
        {
            using var upload = await rider.PostAsJsonAsync(activity + "/sync",
                JsonSerializer.Deserialize<JsonElement>(ActivityRules.Write(recording)));
            upload.EnsureSuccessStatusCode();
        }
        var offer = await rider.GetFromJsonAsync<JsonElement>(activity + "/ftp");
        Assert.True(offer.GetProperty("canUpdate").GetBoolean());
        Assert.Equal(255, offer.GetProperty("assessment").GetProperty("proposedWatts").GetInt32());
        Assert.Equal(sourceKind, offer.GetProperty("assessment").GetProperty("effort").GetProperty("sourceKind").GetString());
        using var stale = await rider.PostAsJsonAsync(activity + "/ftp", new { action = "accept", currentFtpWatts = 248 });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        revisionBump.Arm(owner, id);
        using (var raced = await rider.PostAsJsonAsync(activity + "/ftp", new { action = "accept", currentFtpWatts = 250 }))
            Assert.Equal(HttpStatusCode.Conflict, raced.StatusCode);
        using (var afterRaceScope = factory.Services.CreateScope())
        {
            var afterRaceDb = afterRaceScope.ServiceProvider.GetRequiredService<AccountDbContext>();
            Assert.Equal(250, await afterRaceDb.RiderProfiles.Where(profile => profile.UserId == owner)
                .Select(profile => profile.Values.FtpWatts).SingleAsync());
            Assert.Empty(await afterRaceDb.MeasurementChanges.Where(change => change.UserId == owner && change.FtpActivityId == id)
                .ToListAsync());
        }
        await using var beforeScope = factory.Services.CreateAsyncScope();
        var beforeDb = beforeScope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var before = await beforeDb.Activities.AsNoTracking().Where(entry => entry.UserId == owner && entry.Id == id)
            .Select(entry => new { entry.RecordingJson, entry.FitFile }).SingleAsync();
        sql.Clear();
        for (var attempt = 0; attempt < 2; attempt++)
        {
            using var accept = await rider.PostAsJsonAsync(activity + "/ftp", new { action = "accept", currentFtpWatts = 250 });
            accept.EnsureSuccessStatusCode();
        }
        var updateSelects = sql.Commands;
        Assert.NotEmpty(updateSelects);
        Assert.All(updateSelects, command =>
        {
            Assert.DoesNotContain("recording", command, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("fit_file", command, StringComparison.OrdinalIgnoreCase);
        });
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var history = await db.MeasurementChanges.SingleAsync(change => change.UserId == owner && change.FtpActivityId == id);
        Assert.Equal(250, history.PreviousFtpWatts);
        Assert.Equal(255, history.FtpWatts);
        Assert.Equal("known", history.FtpStatus);
        Assert.Equal("ftp-20-minute", history.FtpMethod);
        var after = await db.Activities.AsNoTracking().SingleAsync(entry => entry.Id == id && entry.UserId == owner);
        Assert.Equal(250, ActivityRules.Read(after.RecordingJson).Snapshot.FtpWatts);
        Assert.Equal(before.RecordingJson, after.RecordingJson);
        Assert.Equal(before.FitFile, after.FitFile);
    }

    [Fact]
    public async Task Opening_a_ramp_rejected_for_target_tolerance_recovers_its_result()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var registration = await Post(rider, "register", new Credentials(NewEmail(), Password));
        registration.EnsureSuccessStatusCode();
        var owner = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
        rider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
        using var profile = await Post(rider, "profile", new SaveProfileRequest(0, true,
            new ProfileValues { FirstName = "Ramp", LastName = "Rider", CountryCode = "SE", FtpWatts = 80, FtpStatus = "estimated" }));
        profile.EnsureSuccessStatusCode();
        await SetCsrf(rider);

        const string rampPath = "/api/v1/library/community/00000000-0000-4000-8000-0000000f7103";
        var ramp = await rider.GetFromJsonAsync<JsonElement>(rampPath);
        using var copy = await rider.PostAsJsonAsync(rampPath + "/copy", new { revisionId = ramp.GetProperty("revisionId").GetGuid() });
        copy.EnsureSuccessStatusCode();
        var item = await copy.Content.ReadFromJsonAsync<JsonElement>();
        var recording = ActivityFitTests.Recording(false);
        var start = recording.Snapshot.StartedAtUtc!.Value;
        var end = start.AddSeconds(380);
        recording = recording with
        {
            OwnerId = owner, VirtualDistance = null,
            Snapshot = recording.Snapshot with
            {
                OwnerId = owner, Workout = WorkoutJson.Read(item.GetProperty("document").GetRawText()),
                WorkoutId = item.GetProperty("id").GetGuid(), WorkoutRevision = 1, FtpWatts = 80,
                Status = "endedEarly", ActiveSeconds = 380, EndedAtUtc = end, UpdatedAtUtc = end,
                RampEnd = new(365, "manual"), Events = [new("start", 0, start), new("endEarly", 380, end)]
            },
            Telemetry = new(1, [new("power", "Test meter", "physical", ["powerWatts"])], [],
                Enumerable.Range(299, 68).Select(second => new ActivitySample
                {
                    SourceId = "power", ActiveSeconds = second, ObservedAtUtc = start.AddSeconds(second),
                    ContinuityId = "same", PowerWatts = 125, CadenceRpm = null, HeartRateBpm = null
                }).ToArray())
        };
        var activity = $"/api/v1/activities/{recording.Id}";
        using var upload = await rider.PostAsJsonAsync(activity + "/sync",
            JsonSerializer.Deserialize<JsonElement>(ActivityRules.Write(recording)));
        upload.EnsureSuccessStatusCode();

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var saved = db.Activities.Where(entry => entry.UserId == owner && entry.Id == recording.Id);
        var original = await saved.AsNoTracking().SingleAsync();
        await saved.ExecuteUpdateAsync(p => p.SetProperty(entry => entry.FtpAssessmentJson,
            """{"method":"ftp-ramp","state":"invalid","reason":"A completed ramp step was outside the target range."}"""));

        var reopened = await rider.GetFromJsonAsync<JsonElement>(activity + "/ftp");
        Assert.True(reopened.GetProperty("canUpdate").GetBoolean());
        Assert.Equal(80, reopened.GetProperty("currentFtpWatts").GetInt32());
        Assert.Equal(94, reopened.GetProperty("assessment").GetProperty("proposedWatts").GetInt32());
        var restored = await saved.AsNoTracking().SingleAsync();
        Assert.Equal(94, JsonSerializer.Deserialize<JsonElement>(restored.FtpAssessmentJson!).GetProperty("proposedWatts").GetInt32());
        Assert.Equal(original.RecordingJson, restored.RecordingJson);
    }

    [Fact]
    public async Task Community_publishes_private_snapshots_and_copies_survive_unpublishing()
    {
        using var factory = database.CreateFactory();
        using var creator = factory.CreateClient();
        using var rider = factory.CreateClient();
        using var anonymous = factory.CreateClient();
        foreach (var client in new[] { creator, rider })
        {
            using var registration = await Post(client, "register", new Credentials(NewEmail(), Password));
            registration.EnsureSuccessStatusCode();
            var account = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!;
            client.DefaultRequestHeaders.Add("X-CoreGrind-Owner", account.Id);
            await SetCsrf(client);
        }

        const string library = "/api/v1/library";
        using var unauthenticated = await anonymous.GetAsync($"{library}/community");
        Assert.Equal(HttpStatusCode.Unauthorized, unauthenticated.StatusCode);
        var document = new WorkoutDocument
        {
            SchemaVersion = 2, DocumentType = "workout", Sport = "cycling", Name = "Snapshot endurance",
            Tags = ["Community Tempo"], BlockDefinitions = [],
            Sequence = [new WorkoutStep { Id = Guid.NewGuid().ToString(), Name = "Steady", Type = "steady", DurationSeconds = 2100, Power = new("ftp", Target: 0.7) }],
        };
        using var saved = await creator.PostAsJsonAsync($"{library}/save", new { expectedRevision = 0, document });
        saved.EnsureSuccessStatusCode();
        var originalId = (await saved.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var original = $"{library}/{originalId}";
        using var privateDraft = await rider.GetAsync(original);
        Assert.Equal(HttpStatusCode.NotFound, privateDraft.StatusCode);
        using var foreignPublish = await rider.PostAsJsonAsync(original + "/publish", new { expectedRevision = 1 });
        Assert.Equal(HttpStatusCode.NotFound, foreignPublish.StatusCode);
        using var publishedBeforeSetup = await creator.PostAsJsonAsync(original + "/publish", new { expectedRevision = 1 });
        publishedBeforeSetup.EnsureSuccessStatusCode();
        var firstPublication = (await publishedBeforeSetup.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var unnamedCreator = await rider.GetFromJsonAsync<JsonElement>($"{library}/community/{firstPublication}");
        Assert.Equal("CoreGrind rider", unnamedCreator.GetProperty("creatorName").GetString());
        using var hideBeforeSetup = await creator.PostAsJsonAsync(original + "/unpublish", new { });
        Assert.Equal(HttpStatusCode.NoContent, hideBeforeSetup.StatusCode);
        var values = new ProfileValues { FirstName = "Community", LastName = "Rider", CountryCode = "SE", FtpWatts = 200, FtpStatus = "estimated" };
        using var profile = await Post(creator, "profile", new { expectedRevision = 0, values, complete = true });
        profile.EnsureSuccessStatusCode();
        using var avatarBody = new ByteArrayContent(new byte[256 * 256 * 4]);
        avatarBody.Headers.ContentType = new("application/octet-stream");
        using var avatarUpload = await creator.PostAsync("/api/v1/account/profile/avatar", avatarBody);
        avatarUpload.EnsureSuccessStatusCode();

        var publishedIds = await Task.WhenAll(Enumerable.Range(0, 2).Select(async _ =>
        {
            using var result = await creator.PostAsJsonAsync(original + "/publish", new { expectedRevision = 1 });
            result.EnsureSuccessStatusCode();
            return (await result.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        }));
        var publicationId = Assert.Single(publishedIds.Distinct());
        Assert.NotEqual(originalId, publicationId);
        var share = $"{library}/community/{publicationId}";
        var results = await rider.GetFromJsonAsync<JsonElement>($"{library}/community?q=community%20rider&tag=Community%20Tempo&minSeconds=1800&maxSeconds=3600&sort=recent");
        Assert.Equal(1, results.GetProperty("total").GetInt32());
        var tags = await rider.GetFromJsonAsync<string[]>($"{library}/community/tags");
        Assert.Contains("Community Tempo", tags!);

        var publicItem = await rider.GetFromJsonAsync<JsonElement>(share);
        var revisionId = publicItem.GetProperty("revisionId").GetGuid();
        Assert.Equal("Community Rider", publicItem.GetProperty("creatorName").GetString());
        Assert.Equal(JsonValueKind.Null, publicItem.GetProperty("ownedWorkoutId").ValueKind);
        var avatar = share + "/avatar/" + publicItem.GetProperty("avatarVersion").GetGuid();
        using var publicAvatar = await rider.GetAsync(avatar);
        Assert.Equal("image/png", publicAvatar.Content.Headers.ContentType?.MediaType);

        using var privateEdit = await creator.PostAsJsonAsync($"{library}/save", new { id = originalId, expectedRevision = 1, document = document with { Name = "Private draft" } });
        privateEdit.EnsureSuccessStatusCode();
        Assert.Equal(document.Name, (await rider.GetFromJsonAsync<JsonElement>(share)).GetProperty("name").GetString());

        var copies = await Task.WhenAll(Enumerable.Range(0, 2).Select(async _ =>
        {
            using var result = await rider.PostAsJsonAsync(share + "/copy", new { revisionId });
            result.EnsureSuccessStatusCode();
            return (Id: (await result.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid(), result.StatusCode);
        }));
        var copyId = Assert.Single(copies.Select(copy => copy.Id).Distinct());
        Assert.Single(copies, copy => copy.StatusCode == HttpStatusCode.Created);
        Assert.Single(copies, copy => copy.StatusCode == HttpStatusCode.OK);
        var copyPath = $"{library}/{copyId}";
        using var copyEdit = await rider.PostAsJsonAsync($"{library}/save", new { id = copyId, expectedRevision = 1, document = document with { Name = "Rider edited copy" } });
        copyEdit.EnsureSuccessStatusCode();
        Assert.Equal(copyId, (await rider.GetFromJsonAsync<JsonElement>(share)).GetProperty("copyId").GetGuid());
        using var updatedProfile = await Post(creator, "profile",
            new { expectedRevision = 1, values = values with { DisplayName = "Updated Byline" }, complete = true });
        updatedProfile.EnsureSuccessStatusCode();
        Assert.Equal("Updated Byline", (await rider.GetFromJsonAsync<JsonElement>(share)).GetProperty("creatorName").GetString());
        using var visibility = await Post(creator, "profile",
            new { expectedRevision = 2, values = values with { AccountVisibility = "private" }, complete = false });
        visibility.EnsureSuccessStatusCode();
        var anonymousItem = await rider.GetFromJsonAsync<JsonElement>(share);
        Assert.Equal("Anonymous rider", anonymousItem.GetProperty("creatorName").GetString());
        Assert.Equal(JsonValueKind.Null, anonymousItem.GetProperty("avatarVersion").ValueKind);
        Assert.Equal(revisionId, anonymousItem.GetProperty("revisionId").GetGuid());
        using var anonymousAvatar = await rider.GetAsync(avatar);
        Assert.Equal(HttpStatusCode.NotFound, anonymousAvatar.StatusCode);
        var byCreator = await rider.GetFromJsonAsync<JsonElement>($"{library}/community?q=community%20rider");
        Assert.Equal(0, byCreator.GetProperty("total").GetInt32());
        var byName = await rider.GetFromJsonAsync<JsonElement>($"{library}/community?q=snapshot%20endurance");
        Assert.Equal("Anonymous rider", Assert.Single(byName.GetProperty("items").EnumerateArray())
            .GetProperty("creatorName").GetString());
        using var publicAgain = await Post(creator, "profile",
            new { expectedRevision = 3, values = values with { AccountVisibility = "public" }, complete = false });
        publicAgain.EnsureSuccessStatusCode();
        using var restoredAvatar = await rider.GetAsync(avatar);
        Assert.Equal(HttpStatusCode.OK, restoredAvatar.StatusCode);
        using var riderProfile = await Post(rider, "profile",
            new { expectedRevision = 0, values = values with { DisplayName = "Remix Rider" }, complete = true });
        riderProfile.EnsureSuccessStatusCode();
        using var fork = await rider.PostAsJsonAsync(copyPath + "/publish", new { expectedRevision = 2 });
        fork.EnsureSuccessStatusCode();
        var forkId = (await fork.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var forkItem = await creator.GetFromJsonAsync<JsonElement>($"{library}/community/{forkId}");
        Assert.Equal("Remix Rider", forkItem.GetProperty("creatorName").GetString());
        Assert.Equal("Rider edited copy", forkItem.GetProperty("name").GetString());
        using var removed = await creator.PostAsJsonAsync(original + "/unpublish", new { });
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        using var staleCopy = await rider.PostAsJsonAsync(share + "/copy", new { revisionId });
        Assert.Equal(HttpStatusCode.NotFound, staleCopy.StatusCode);
        using var oldAvatar = await rider.GetAsync(avatar);
        Assert.Equal(HttpStatusCode.NotFound, oldAvatar.StatusCode);
        var savedCopy = await rider.GetFromJsonAsync<JsonElement>(copyPath);
        Assert.Equal("Rider edited copy", savedCopy.GetProperty("name").GetString());
        Assert.Equal(JsonValueKind.Null, savedCopy.GetProperty("source").ValueKind);

        using var republished = await creator.PostAsJsonAsync(original + "/publish", new { expectedRevision = 2 });
        republished.EnsureSuccessStatusCode();
        Assert.Equal(publicationId, (await republished.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid());
        Assert.Equal("Private draft", (await rider.GetFromJsonAsync<JsonElement>(share)).GetProperty("name").GetString());
        Assert.Equal(publicationId, (await rider.GetFromJsonAsync<JsonElement>(copyPath)).GetProperty("source").GetProperty("id").GetGuid());
        using var wrongRevision = await rider.PostAsJsonAsync(share + "/copy", new { revisionId });
        Assert.Equal(HttpStatusCode.Conflict, wrongRevision.StatusCode);

        using var trashed = await creator.PostAsJsonAsync(original + "/delete", new { expectedRevision = 2 });
        Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);
        using var restored = await creator.PostAsJsonAsync(original + "/restore", new { expectedRevision = 3 });
        restored.EnsureSuccessStatusCode();
        using var privateAfterRestore = await rider.GetAsync(share);
        Assert.Equal(HttpStatusCode.NotFound, privateAfterRestore.StatusCode);
    }

    [Fact]
    public async Task Anonymous_session_is_rejected_without_redirect_or_cache()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        using var response = await client.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Null(response.Headers.Location);
        Assert.True(response.Headers.CacheControl?.NoStore);
    }

    [Theory]
    [InlineData("register")]
    [InlineData("login")]
    public async Task Anonymous_writes_require_matching_antiforgery_cookie_and_header(string action)
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        using var missing = await client.PostAsJsonAsync($"/api/v1/account/{action}", new Credentials(NewEmail(), Password));
        Assert.Equal(HttpStatusCode.BadRequest, missing.StatusCode);
        await SetCsrf(client);
        client.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        client.DefaultRequestHeaders.Add("X-CSRF-TOKEN", "invalid");
        using var invalid = await client.PostAsJsonAsync($"/api/v1/account/{action}", new Credentials(NewEmail(), Password));
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
    }

    [Fact]
    public async Task Registration_persists_hashed_password_and_server_owned_identity()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        var email = NewEmail();
        using var registration = await Post(client, "register", new Credentials(email, Password));
        Assert.Equal(HttpStatusCode.OK, registration.StatusCode);
        var created = (await registration.Content.ReadFromJsonAsync<SessionResponse>())!;
        var session = await client.GetFromJsonAsync<SessionResponse>("/api/v1/account/session?userId=someone-else");
        Assert.Equal(created, session);
        Assert.Equal(email, session!.Email);
        var cookie = SessionCookie(registration);
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=lax", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("expires=", cookie, StringComparison.OrdinalIgnoreCase);
        using var scope = factory.Services.CreateScope();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>();
        var user = (await users.FindByIdAsync(created.Id))!;
        Assert.NotEqual(Password, user.PasswordHash);
        Assert.True(await users.CheckPasswordAsync(user, Password));
    }

    [Theory]
    [InlineData("bad-email", Password)]
    [InlineData("someone@example.invalid", "short")]
    [InlineData(null, Password)]
    [InlineData("someone@example.invalid", null)]
    public async Task Invalid_registration_is_rejected(string? email, string? password)
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        using var response = await Post(client, "register", new Credentials(email, password));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        using var session = await client.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.Unauthorized, session.StatusCode);
    }

    [Fact]
    public async Task Registration_can_be_disabled_and_duplicates_are_rejected()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        var credentials = new Credentials(NewEmail(), Password);
        using var first = await Post(client, "register", credentials);
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        using var other = factory.CreateClient();
        using var duplicate = await Post(other, "register", credentials);
        Assert.Equal(HttpStatusCode.BadRequest, duplicate.StatusCode);
        using var closed = database.CreateFactory(registration: false);
        using var closedClient = closed.CreateClient();
        using var denied = await Post(closedClient, "register", new Credentials(NewEmail(), Password));
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        // Closing registration must leave existing accounts able to sign in.
        using var login = await Post(closedClient, "login", credentials);
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
    }

    [Fact]
    public async Task Login_failure_is_generic_and_account_locks_after_five_failures()
    {
        using var factory = database.CreateFactory();
        using var creator = factory.CreateClient();
        var email = NewEmail();
        using var registration = await Post(creator, "register", new Credentials(email, Password));
        using var client = factory.CreateClient();
        using var unknown = await Post(client, "login", new Credentials(NewEmail(), Password));
        var generic = (await unknown.Content.ReadFromJsonAsync<ProblemDetails>())!.Title;
        for (var index = 0; index < 5; index++)
        {
            using var wrong = await Post(client, "login", new Credentials(email, "incorrect long passphrase"));
            Assert.Equal(HttpStatusCode.Unauthorized, wrong.StatusCode);
            Assert.Equal(generic, (await wrong.Content.ReadFromJsonAsync<ProblemDetails>())!.Title);
        }
        using var locked = await Post(client, "login", new Credentials(email, Password));
        Assert.Equal(HttpStatusCode.Unauthorized, locked.StatusCode);
    }

    [Fact]
    public async Task Failed_sign_ins_lock_the_account_only_for_the_failing_address()
    {
        var clock = new AccountClock();
        using var factory = SignInFactory(clock);
        var email = NewEmail();
        using (var creator = factory.CreateClient())
        using (var registration = await Post(creator, "register", new Credentials(email, Password))) { }
        using var attacker = ClientAt(factory, "198.51.100.7");
        using var rider = ClientAt(factory, "203.0.113.9");
        using var attackerV6 = ClientAt(factory, "2001:db8:1:2::1");
        using var sameV6Prefix = ClientAt(factory, "2001:db8:1:2::ffff");
        using var otherV6Prefix = ClientAt(factory, "2001:db8:1:3::1");

        await FailSignIns(attacker, email, SignInLockout.MaxFailures);
        await ExpectSignIn(attacker, email, HttpStatusCode.Unauthorized);
        // Another address still signs in, and Identity's account-wide lockout is untouched.
        await ExpectSignIn(rider, email, HttpStatusCode.OK);
        using (var scope = factory.Services.CreateScope())
        {
            var user = (await scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>().FindByEmailAsync(email))!;
            Assert.Equal(0, user.AccessFailedCount);
            Assert.Null(user.LockoutEnd);
        }

        // An IPv6 /64 counts as one address.
        await FailSignIns(attackerV6, email, SignInLockout.MaxFailures);
        await ExpectSignIn(sameV6Prefix, email, HttpStatusCode.Unauthorized);
        await ExpectSignIn(otherV6Prefix, email, HttpStatusCode.OK);

        // The lock ends after its duration.
        clock.Advance(SignInLockout.Duration);
        await ExpectSignIn(attacker, email, HttpStatusCode.OK);

        // Failures older than the window no longer count towards a lock.
        await FailSignIns(rider, email, SignInLockout.MaxFailures - 1);
        clock.Advance(SignInLockout.Window + TimeSpan.FromSeconds(1));
        await FailSignIns(rider, email, SignInLockout.MaxFailures - 1);
        await ExpectSignIn(rider, email, HttpStatusCode.OK);
    }

    [Fact]
    public async Task Password_reset_clears_address_locks_and_retention_removes_expired_failures()
    {
        var clock = new AccountClock();
        using var factory = SignInFactory(clock);
        var email = NewEmail();
        var other = NewEmail();
        using (var creator = factory.CreateClient())
        using (var registration = await Post(creator, "register", new Credentials(email, Password))) { }
        using (var creator = factory.CreateClient())
        using (var registration = await Post(creator, "register", new Credentials(other, Password))) { }
        using var client = ClientAt(factory, "198.51.100.8");

        await FailSignIns(client, email, SignInLockout.MaxFailures);
        await FailSignIns(client, other, 1);
        using (var scope = factory.Services.CreateScope())
            Assert.True((await scope.ServiceProvider.GetRequiredService<PasswordRecovery>()
                .ResetAsync(email, NewPassword, NewPassword)).Succeeded);
        await ExpectSignIn(client, email, HttpStatusCode.OK, NewPassword);

        await using var retentionScope = factory.Services.CreateAsyncScope();
        var db = retentionScope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var otherId = (await db.Users.SingleAsync(user => user.Email == other)).Id;
        await AccountActivityRetention.PruneAsync(db, clock.GetUtcNow(), new AccountActivityRetentionOptions(), default);
        Assert.Equal(1, await db.AccountSignInFailures.CountAsync(failure => failure.UserId == otherId));
        await AccountActivityRetention.PruneAsync(db, clock.GetUtcNow() + SignInLockout.Window,
            new AccountActivityRetentionOptions(), default);
        Assert.False(await db.AccountSignInFailures.AnyAsync(failure => failure.UserId == otherId));
    }

    private WebApplicationFactory<Program> SignInFactory(AccountClock clock) =>
        database.CreateFactory().WithWebHostBuilder(builder => builder.ConfigureServices(services =>
        {
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton<IStartupFilter, TestClientAddress>();
            services.AddHttpContextAccessor();
            services.AddScoped<IPasswordHasher<AccountUser>, DisconnectingPasswordHasher>();
        }));

    private static HttpClient ClientAt(WebApplicationFactory<Program> factory, string address)
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add(TestClientAddress.Header, address);
        return client;
    }

    private static async Task FailSignIns(HttpClient client, string email, int count)
    {
        for (var index = 0; index < count; index++)
            await ExpectSignIn(client, email, HttpStatusCode.Unauthorized, "incorrect long passphrase");
    }

    private static async Task ExpectSignIn(HttpClient client, string email, HttpStatusCode expected, string password = Password)
    {
        using var response = await Post(client, "login", new Credentials(email, password));
        Assert.Equal(expected, response.StatusCode);
    }

    // Test servers have no client address; this sets one per request so lockout keys can differ.
    // It can also simulate a client that disconnects right after its password is checked.
    private sealed class TestClientAddress : IStartupFilter
    {
        public const string Header = "X-Test-Client-Address";
        public const string DisconnectHeader = "X-Test-Disconnect-After-Password";

        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use((context, following) =>
            {
                if (IPAddress.TryParse(context.Request.Headers[Header], out var address))
                    context.Connection.RemoteIpAddress = address;
                if (context.Request.Headers.ContainsKey(DisconnectHeader))
                {
                    var disconnect = new CancellationTokenSource();
                    context.Response.RegisterForDispose(disconnect);
                    context.Items[DisconnectHeader] = disconnect;
                    context.RequestAborted = disconnect.Token;
                }
                return following(context);
            });
            next(app);
        };
    }

    private sealed class DisconnectingPasswordHasher(IHttpContextAccessor accessor, IOptions<PasswordHasherOptions> options)
        : PasswordHasher<AccountUser>(options)
    {
        public override PasswordVerificationResult VerifyHashedPassword(AccountUser user, string hashedPassword,
            string providedPassword)
        {
            var result = base.VerifyHashedPassword(user, hashedPassword, providedPassword);
            if (accessor.HttpContext?.Items[TestClientAddress.DisconnectHeader] is CancellationTokenSource disconnect)
                disconnect.Cancel();
            return result;
        }
    }

    [Fact]
    public async Task Five_failures_that_do_not_fit_in_one_window_never_lock()
    {
        var clock = new AccountClock();
        using var factory = SignInFactory(clock);
        var email = NewEmail();
        using (var creator = factory.CreateClient())
        using (var registration = await Post(creator, "register", new Credentials(email, Password))) { }
        using var client = ClientAt(factory, "198.51.100.9");

        // Each failure is well within the window of the previous one, but the five span more than the window.
        var spacing = SignInLockout.Window / (SignInLockout.MaxFailures - 1) + TimeSpan.FromSeconds(1);
        for (var index = 0; index < SignInLockout.MaxFailures; index++)
        {
            await FailSignIns(client, email, 1);
            clock.Advance(spacing);
        }
        await ExpectSignIn(client, email, HttpStatusCode.OK);

        // Five inside the window still lock.
        await FailSignIns(client, email, SignInLockout.MaxFailures - 1);
        clock.Advance(SignInLockout.Window - TimeSpan.FromSeconds(1));
        await FailSignIns(client, email, 1);
        await ExpectSignIn(client, email, HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task A_failure_write_that_times_out_returns_503()
    {
        var clock = new AccountClock();
        using var factory = SignInFactory(clock);
        var email = NewEmail();
        using (var creator = factory.CreateClient())
        using (var registration = await Post(creator, "register", new Credentials(email, Password))) { }
        using var client = ClientAt(factory, "198.51.100.12");
        await FailSignIns(client, email, 1);

        // Another transaction holds the failure row, so the next failure's write waits until its timeout.
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var userId = (await db.Users.SingleAsync(user => user.Email == email)).Id;
        await using (var holding = await db.Database.BeginTransactionAsync())
        {
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT 1 FROM account_sign_in_failures WHERE user_id = {userId} FOR UPDATE");
            using var slow = await Post(client, "login", new Credentials(email, "incorrect long passphrase"));
            Assert.Equal(HttpStatusCode.ServiceUnavailable, slow.StatusCode);
            await holding.RollbackAsync();
        }

        // The timed-out failure was not counted.
        Assert.Single((await db.AccountSignInFailures.AsNoTracking().SingleAsync(failure => failure.UserId == userId)).FailedAtUtc);
    }

    [Fact]
    public async Task Sign_ins_to_an_unconfirmed_account_are_not_counted_as_failures()
    {
        var clock = new AccountClock();
        using var factory = SignInFactory(clock);
        var email = NewEmail();
        string userId;
        using (var scope = factory.Services.CreateScope())
        {
            var users = scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>();
            var user = new AccountUser { UserName = email, Email = email, EmailConfirmationRequired = true };
            Assert.True((await users.CreateAsync(user, Password)).Succeeded);
            userId = user.Id;
        }
        using var client = ClientAt(factory, "198.51.100.10");

        await FailSignIns(client, email, SignInLockout.MaxFailures + 1);
        await using (var scope = factory.Services.CreateAsyncScope())
            Assert.False(await scope.ServiceProvider.GetRequiredService<AccountDbContext>()
                .AccountSignInFailures.AnyAsync(failure => failure.UserId == userId));

        // Once confirmed, the account signs in from the same address.
        using (var scope = factory.Services.CreateScope())
        {
            var users = scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>();
            var user = (await users.FindByIdAsync(userId))!;
            user.EmailConfirmed = true;
            Assert.True((await users.UpdateAsync(user)).Succeeded);
        }
        await ExpectSignIn(client, email, HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_failure_is_recorded_even_if_the_client_disconnects_after_the_password_check()
    {
        var clock = new AccountClock();
        using var factory = SignInFactory(clock);
        var email = NewEmail();
        using (var creator = factory.CreateClient())
        using (var registration = await Post(creator, "register", new Credentials(email, Password))) { }
        using var disconnecting = ClientAt(factory, "198.51.100.11");
        disconnecting.DefaultRequestHeaders.Add(TestClientAddress.DisconnectHeader, "1");

        for (var index = 0; index < SignInLockout.MaxFailures; index++)
        {
            // The response to an aborted request does not matter; the client is gone.
            try { using var response = await Post(disconnecting, "login", new Credentials(email, "incorrect long passphrase")); }
            catch (Exception exception) when (exception is OperationCanceledException or HttpRequestException) { }
        }

        using var sameAddress = ClientAt(factory, "198.51.100.11");
        await ExpectSignIn(sameAddress, email, HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Persistent_login_has_expiry_and_two_accounts_remain_distinct()
    {
        using var factory = database.CreateFactory();
        using var alice = factory.CreateClient();
        using var bob = factory.CreateClient();
        var email = NewEmail();
        using var registeredAlice = await Post(alice, "register", new Credentials(email, Password));
        using var registeredBob = await Post(bob, "register", new Credentials(NewEmail(), Password));
        using var login = await Post(alice, "login", new Credentials(email, Password, true));
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        Assert.Contains("expires=", SessionCookie(login), StringComparison.OrdinalIgnoreCase);
        var aliceSession = await alice.GetFromJsonAsync<SessionResponse>("/api/v1/account/session");
        var bobSession = await bob.GetFromJsonAsync<SessionResponse>("/api/v1/account/session");
        Assert.NotEqual(aliceSession!.Id, bobSession!.Id);
        Assert.NotEqual(aliceSession.Email, bobSession.Email);
    }

    [Theory]
    [InlineData("logout", HttpStatusCode.OK)]
    [InlineData("logout-everywhere", HttpStatusCode.Unauthorized)]
    public async Task Logout_requires_csrf_and_revokes_the_requested_scope(string route, HttpStatusCode secondBrowserStatus)
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        using var secondBrowser = factory.CreateClient();
        var credentials = new Credentials(NewEmail(), Password);
        using var registration = await Post(client, "register", credentials);
        var cookie = SessionCookie(registration).Split(';')[0];
        using var login = await Post(secondBrowser, "login", credentials with { RememberMe = true });
        login.EnsureSuccessStatusCode();
        // The anonymous CSRF token from registration is invalid after identity changes.
        using var stale = await client.PostAsJsonAsync($"/api/v1/account/{route}", new { });
        Assert.Equal(HttpStatusCode.BadRequest, stale.StatusCode);
        using var logout = await Post(client, route, new { });
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        using var replay = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        replay.DefaultRequestHeaders.Add("Cookie", cookie);
        using var rejected = await replay.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.Unauthorized, rejected.StatusCode);
        using var original = await client.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.Unauthorized, original.StatusCode);
        using var separate = await secondBrowser.GetAsync("/api/v1/account/session");
        Assert.Equal(secondBrowserStatus, separate.StatusCode);
    }

    [Fact]
    public async Task Expired_cookie_is_rejected_without_sliding_renewal()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        using var registration = await Post(client, "register", new Credentials(NewEmail(), Password));
        factory.Clock.Advance(TimeSpan.FromHours(7));
        using var valid = await client.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.OK, valid.StatusCode);
        Assert.False(valid.Headers.TryGetValues("Set-Cookie", out _));
        factory.Clock.Advance(TimeSpan.FromHours(2));
        using var expired = await client.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.Unauthorized, expired.StatusCode);
    }

    [Fact]
    public async Task Persistent_protected_key_ring_restores_session_after_host_restart()
    {
        string cookie;
        SessionResponse? session;
        using (var first = database.CreateFactory())
        using (var client = first.CreateClient())
        {
            using var registration = await Post(client, "register", new Credentials(NewEmail(), Password));
            session = await registration.Content.ReadFromJsonAsync<SessionResponse>();
            cookie = SessionCookie(registration).Split(';')[0];
        }
        using var restarted = database.CreateFactory();
        using var restored = restarted.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        restored.DefaultRequestHeaders.Add("Cookie", cookie);
        Assert.Equal(session, await restored.GetFromJsonAsync<SessionResponse>("/api/v1/account/session"));
        var keyFiles = Directory.GetFiles(database.KeysPath, "key-*.xml");
        Assert.NotEmpty(keyFiles);
        Assert.All(keyFiles, path => Assert.Contains("encryptedSecret", File.ReadAllText(path)));
    }

    [Fact]
    public async Task Database_loss_is_unavailable_not_anonymous_and_liveness_still_works()
    {
        var outage = new DatabaseOutage();
        using var root = database.CreateFactory();
        using var factory = root.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            services.AddDbContext<AccountDbContext>(options => options.AddInterceptors(outage))));
        using var signedIn = factory.CreateClient();
        using var registration = await Post(signedIn, "register", new Credentials(NewEmail(), Password));
        var cookie = SessionCookie(registration).Split(';')[0];

        outage.Unavailable = true;
        using var client = factory.CreateClient();
        using var response = await Post(client, "login", new Credentials(NewEmail(), Password));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.DoesNotContain("Simulated database outage", await response.Content.ReadAsStringAsync());
        Assert.Equal("Healthy", await client.GetStringAsync("/health"));
        using var authenticated = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        authenticated.DefaultRequestHeaders.Add("Cookie", cookie);
        using var session = await authenticated.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, session.StatusCode);
        Assert.False(session.Headers.TryGetValues("Set-Cookie", out _));
        using var unavailableChange = await authenticated.PostAsJsonAsync("/api/v1/account/password",
            new PasswordChangeRequest(Password, NewPassword, NewPassword));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, unavailableChange.StatusCode);
        Assert.Equal("Healthy", await authenticated.GetStringAsync("/health"));
    }

    private sealed class DatabaseOutage : DbConnectionInterceptor
    {
        public bool Unavailable { get; set; }

        public override ValueTask<InterceptionResult> ConnectionOpeningAsync(System.Data.Common.DbConnection connection,
            ConnectionEventData eventData, InterceptionResult result, CancellationToken cancellationToken = default)
        {
            if (Unavailable) throw new NpgsqlException("Simulated database outage");
            return ValueTask.FromResult(result);
        }
    }

    private sealed class ActivitySelectCapture : DbCommandInterceptor
    {
        private readonly System.Collections.Concurrent.ConcurrentQueue<string> commands = new();
        public string[] Commands => commands.ToArray();
        public void Clear() { while (commands.TryDequeue(out _)) { } }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            if (command.CommandText.TrimStart().StartsWith("SELECT", StringComparison.OrdinalIgnoreCase))
                commands.Enqueue(command.CommandText);
            return ValueTask.FromResult(result);
        }
    }

    private sealed class ActivityRevisionBump : SaveChangesInterceptor
    {
        private string? owner;
        private Guid activityId;
        private int armed;

        public void Arm(string userId, Guid id)
        {
            owner = userId;
            activityId = id;
            Interlocked.Exchange(ref armed, 1);
        }

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData,
            InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (Interlocked.Exchange(ref armed, 0) == 1)
            {
                await using var connection = new NpgsqlConnection(eventData.Context!.Database.GetConnectionString());
                await connection.OpenAsync(cancellationToken);
                await using var command = connection.CreateCommand();
                command.CommandText = "UPDATE activities SET revision = revision + 1 WHERE user_id = @owner AND id = @id";
                command.Parameters.AddWithValue("owner", owner!);
                command.Parameters.AddWithValue("id", activityId);
                Assert.Equal(1, await command.ExecuteNonQueryAsync(cancellationToken));
            }
            return result;
        }
    }

    [Fact]
    public async Task Missing_configuration_leaves_public_endpoints_available()
    {
        using var factory = database.CreateFactory(connection: "");
        using var client = factory.CreateClient();
        using var session = await client.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, session.StatusCode);
        Assert.Equal("Healthy", await client.GetStringAsync("/health"));
    }

    [Fact]
    public async Task Credential_attempts_are_rate_limited()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        await SetCsrf(client);
        for (var index = 0; index < 20; index++)
        {
            using var attempt = await client.PostAsJsonAsync("/api/v1/account/login", new Credentials("invalid", "short"));
            Assert.Equal(HttpStatusCode.BadRequest, attempt.StatusCode);
        }
        using var limited = await client.PostAsJsonAsync("/api/v1/account/login", new Credentials("invalid", "short"));
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Production_requires_https_and_sets_secure_cookies(bool allowUnencryptedKeys)
    {
        using var factory = database.CreateFactory(environment: "Production",
            keysPath: allowUnencryptedKeys ? Path.Combine(database.KeysPath, "without-certificate") : null,
            certificatePath: allowUnencryptedKeys ? "" : null, allowUnencryptedKeys: allowUnencryptedKeys);
        using var http = factory.CreateClient();
        using var denied = await http.GetAsync("/api/v1/account/csrf");
        Assert.Equal(HttpStatusCode.BadRequest, denied.StatusCode);
        using var https = factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost") });
        using var csrf = await https.GetAsync("/api/v1/account/csrf");
        Assert.Contains("secure", string.Join(';', csrf.Headers.GetValues("Set-Cookie")), StringComparison.OrdinalIgnoreCase);
        using var registered = await Post(https, "register", new Credentials(NewEmail(), Password));
        Assert.Equal(HttpStatusCode.OK, registered.StatusCode);
        Assert.Contains("secure", SessionCookie(registered), StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void Production_accounts_fail_startup_without_persistent_keys(bool allowUnencryptedKeys)
    {
        using var factory = database.CreateFactory(environment: "Production", keysPath: "",
            certificatePath: allowUnencryptedKeys ? "" : null, allowUnencryptedKeys: allowUnencryptedKeys);
        var exception = Assert.Throws<InvalidOperationException>(() => factory.CreateClient());
        Assert.Contains("DataProtection:KeysPath", exception.Message);
    }

    [Fact]
    public async Task Tampered_cookie_is_rejected()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        using var registration = await Post(client, "register", new Credentials(NewEmail(), Password));
        var cookie = SessionCookie(registration).Split(';')[0];
        using var tampered = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        tampered.DefaultRequestHeaders.Add("Cookie", cookie[..30] + "invalid" + cookie[30..]);
        using var response = await tampered.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Login_normalizes_email_and_persistent_session_expires_after_thirty_days()
    {
        using var factory = database.CreateFactory();
        using var creator = factory.CreateClient();
        var email = NewEmail();
        using var registration = await Post(creator, "register", new Credentials(email, Password));
        using var client = factory.CreateClient();
        using var login = await Post(client, "login", new Credentials($" {email.ToUpperInvariant()} ", Password, true));
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        factory.Clock.Advance(TimeSpan.FromDays(29));
        using var valid = await client.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.OK, valid.StatusCode);
        factory.Clock.Advance(TimeSpan.FromDays(2));
        using var expired = await client.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.Unauthorized, expired.StatusCode);
    }

    [Fact]
    public async Task Excessive_input_is_rejected()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        using var password = await Post(client, "register", new Credentials(NewEmail(), new string('x', 129)));
        Assert.Equal(HttpStatusCode.BadRequest, password.StatusCode);
        using var email = await Post(client, "register", new Credentials(new string('x', 255) + "@example.invalid", Password));
        Assert.Equal(HttpStatusCode.BadRequest, email.StatusCode);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("A different confirmation 11")]
    public async Task Registration_requires_matching_confirmation_without_creating_an_account(string? confirmation)
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        var email = NewEmail();
        using var response = await Post(client, "register", new RegistrationRequest(email, Password, confirmation));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        using var scope = factory.Services.CreateScope();
        Assert.Null(await scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>().FindByEmailAsync(email));
    }

    [Fact]
    public async Task Password_change_revokes_all_existing_cookies_and_changes_only_the_authenticated_user()
    {
        using var factory = database.CreateFactory();
        using var alice = factory.CreateClient();
        using var bob = factory.CreateClient();
        var aliceEmail = NewEmail();
        var bobEmail = NewEmail();
        using var registeredAlice = await Post(alice, "register", new Credentials(aliceEmail, Password));
        using var registeredBob = await Post(bob, "register", new Credentials(bobEmail, Password));
        var bobIdentity = (await registeredBob.Content.ReadFromJsonAsync<SessionResponse>())!;
        var oldCookie = SessionCookie(registeredAlice).Split(';')[0];
        using var changed = await Post(alice, "password", new
        {
            currentPassword = Password, newPassword = NewPassword, confirmPassword = NewPassword, userId = bobIdentity.Id,
        });
        Assert.Equal(HttpStatusCode.NoContent, changed.StatusCode);
        using var signedOut = await alice.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.Unauthorized, signedOut.StatusCode);
        using var replay = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        replay.DefaultRequestHeaders.Add("Cookie", oldCookie);
        using var revoked = await replay.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.Unauthorized, revoked.StatusCode);
        Assert.Equal(bobIdentity, await bob.GetFromJsonAsync<SessionResponse>("/api/v1/account/session"));
        using var login = factory.CreateClient();
        using var oldLogin = await Post(login, "login", new Credentials(aliceEmail, Password));
        Assert.Equal(HttpStatusCode.Unauthorized, oldLogin.StatusCode);
        using var newLogin = await Post(login, "login", new Credentials(aliceEmail, NewPassword));
        Assert.Equal(HttpStatusCode.OK, newLogin.StatusCode);
        using var bobLogin = await Post(bob, "login", new Credentials(bobEmail, Password));
        Assert.Equal(HttpStatusCode.OK, bobLogin.StatusCode);
    }

    [Theory]
    [InlineData(null, NewPassword, NewPassword)]
    [InlineData("short", NewPassword, NewPassword)]
    [InlineData(Password, "short", "short")]
    [InlineData(Password, NewPassword, null)]
    [InlineData(Password, NewPassword, Password)]
    [InlineData(Password, Password, Password)]
    [InlineData("Incorrect old passphrase", NewPassword, NewPassword)]
    public async Task Invalid_password_change_preserves_password_and_session(string? current, string? password, string? confirmation)
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        var email = NewEmail();
        using var registration = await Post(client, "register", new Credentials(email, Password));
        using var response = await Post(client, "password", new PasswordChangeRequest(current, password, confirmation));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        using var session = await client.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.OK, session.StatusCode);
        using var other = factory.CreateClient();
        using var originalLogin = await Post(other, "login", new Credentials(email, Password));
        Assert.Equal(HttpStatusCode.OK, originalLogin.StatusCode);
    }

    [Fact]
    public async Task Password_change_requires_authentication_and_fresh_csrf()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        var request = new PasswordChangeRequest(Password, NewPassword, NewPassword);
        using var anonymous = await Post(client, "password", request);
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        using var registration = await Post(client, "register", new Credentials(NewEmail(), Password));
        using var stale = await client.PostAsJsonAsync("/api/v1/account/password", request);
        Assert.Equal(HttpStatusCode.BadRequest, stale.StatusCode);
        await SetCsrf(client);
        client.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        using var missing = await client.PostAsJsonAsync("/api/v1/account/password", request);
        Assert.Equal(HttpStatusCode.BadRequest, missing.StatusCode);
        factory.Clock.Advance(TimeSpan.FromHours(9));
        using var expired = await client.PostAsJsonAsync("/api/v1/account/password", request);
        Assert.Equal(HttpStatusCode.Unauthorized, expired.StatusCode);
    }

    [Fact]
    public async Task Repeated_incorrect_current_password_locks_out_further_changes()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        using var registration = await Post(client, "register", new Credentials(NewEmail(), Password));
        for (var index = 0; index < 5; index++)
        {
            using var failed = await Post(client, "password", new PasswordChangeRequest("Incorrect old passphrase", NewPassword, NewPassword));
            Assert.Equal(HttpStatusCode.BadRequest, failed.StatusCode);
        }
        using var locked = await Post(client, "password", new PasswordChangeRequest(Password, NewPassword, NewPassword));
        Assert.Equal(HttpStatusCode.BadRequest, locked.StatusCode);
    }

    [Fact]
    public async Task Operator_recovery_unlocks_account_and_revokes_sessions()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        var email = NewEmail();
        using var registration = await Post(client, "register", new Credentials(email, Password));
        using (var scope = factory.Services.CreateScope())
        {
            var users = scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>();
            var user = (await users.FindByEmailAsync(email))!;
            Assert.True((await users.SetLockoutEndDateAsync(user, DateTimeOffset.UtcNow.AddHours(1))).Succeeded);
            Assert.True((await scope.ServiceProvider.GetRequiredService<PasswordRecovery>()
                .ResetAsync(email, NewPassword, NewPassword)).Succeeded);
        }
        using var revoked = await client.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.Unauthorized, revoked.StatusCode);
        using var login = factory.CreateClient();
        using var oldLogin = await Post(login, "login", new Credentials(email, Password));
        Assert.Equal(HttpStatusCode.Unauthorized, oldLogin.StatusCode);
        using var newLogin = await Post(login, "login", new Credentials(email, NewPassword));
        Assert.Equal(HttpStatusCode.OK, newLogin.StatusCode);
    }

    [Theory]
    [InlineData("short", "short")]
    [InlineData(NewPassword, null)]
    [InlineData(NewPassword, Password)]
    public async Task Invalid_operator_recovery_does_not_change_account(string? password, string? confirmation)
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        var email = NewEmail();
        using var registration = await Post(client, "register", new Credentials(email, Password));
        using var scope = factory.Services.CreateScope();
        Assert.False((await scope.ServiceProvider.GetRequiredService<PasswordRecovery>()
            .ResetAsync(email, password, confirmation)).Succeeded);
        using var session = await client.GetAsync("/api/v1/account/session");
        Assert.Equal(HttpStatusCode.OK, session.StatusCode);
    }

    [Fact]
    public async Task Operator_recovery_rejects_unknown_account()
    {
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        Assert.False((await scope.ServiceProvider.GetRequiredService<PasswordRecovery>()
            .ResetAsync(NewEmail(), NewPassword, NewPassword)).Succeeded);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Recovery_command_rejects_redirected_input_and_extra_arguments(bool extraArguments)
    {
        using var process = new System.Diagnostics.Process
        {
            StartInfo = new System.Diagnostics.ProcessStartInfo("dotnet")
            {
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                CreateNoWindow = true,
            },
        };
        process.StartInfo.ArgumentList.Add(typeof(Program).Assembly.Location);
        process.StartInfo.ArgumentList.Add("--reset-password");
        if (extraArguments) process.StartInfo.ArgumentList.Add("Do-not-echo-this-test-argument");
        process.StartInfo.Environment["ASPNETCORE_ENVIRONMENT"] = "Testing";
        process.Start();
        var output = process.StandardOutput.ReadToEndAsync();
        var error = process.StandardError.ReadToEndAsync();
        await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(15));
        Assert.Equal(2, process.ExitCode);
        var text = await output + await error;
        Assert.Contains(extraArguments ? "alone" : "interactive terminal", text);
        Assert.DoesNotContain("Do-not-echo-this-test-argument", text);
    }

    [Fact]
    public async Task Password_reset_requires_recovery_proof()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        const string password = "Synthetic reset password 42";
        using var response = await Post(client, "reset-password", new { newPassword = password, confirmPassword = password });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    private static string SessionCookie(HttpResponseMessage response) =>
        response.Headers.GetValues("Set-Cookie").Single(value => value.StartsWith("CoreGrind.Session=", StringComparison.Ordinal));

    private static async Task SetCsrf(HttpClient client)
    {
        var csrf = (await client.GetFromJsonAsync<Csrf>("/api/v1/account/csrf"))!;
        client.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        client.DefaultRequestHeaders.Add("X-CSRF-TOKEN", csrf.Token);
    }

    private static async Task<HttpResponseMessage> Post(HttpClient client, string path, object data)
    {
        await SetCsrf(client);
        if (path == "register" && data is Credentials credentials)
            data = new RegistrationRequest(credentials.Email, credentials.Password, credentials.Password);
        using var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/account/{path}")
        {
            Content = JsonContent.Create(data),
        };
        if (path == "profile" && !client.DefaultRequestHeaders.Contains("X-CoreGrind-Owner"))
        {
            var session = await client.GetFromJsonAsync<SessionResponse>("/api/v1/account/session");
            request.Headers.Add("X-CoreGrind-Owner", session!.Id);
        }
        var response = await client.SendAsync(request);
        return await TestConfirmationMail.CompleteRegistrationAsync(client, path, data, response);
    }

    private sealed record Csrf(string Token);
}

public sealed class AccountDatabase : IAsyncLifetime
{
    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
    private readonly string _directory = Path.Combine(Path.GetTempPath(), $"coregrind-account-tests-{Guid.NewGuid():N}");
    public string KeysPath => Path.Combine(_directory, "keys");
    public string CertificatePath => Path.Combine(_directory, "protection.pfx");

    public AccountFactory CreateFactory(string? connection = null, bool registration = true, string environment = "Testing",
        string? keysPath = null, string? certificatePath = null, bool allowUnencryptedKeys = false,
        bool requireInstanceSetup = false) =>
        new(connection ?? _postgres.GetConnectionString(), registration, environment, keysPath ?? KeysPath,
            certificatePath ?? CertificatePath, allowUnencryptedKeys, requireInstanceSetup);

    public async Task InitializeAsync()
    {
        Directory.CreateDirectory(_directory);
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest("CN=CoreGrind automated test only", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        using var certificate = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(1));
        await File.WriteAllBytesAsync(CertificatePath, certificate.Export(X509ContentType.Pfx));
        await _postgres.StartAsync();
    }

    public async Task DisposeAsync()
    {
        await _postgres.DisposeAsync();
        Directory.Delete(_directory, recursive: true);
    }
}

public sealed class AccountFactory(string connection, bool registration, string environment, string keysPath,
    string certificatePath, bool allowUnencryptedKeys, bool requireInstanceSetup)
    : WebApplicationFactory<Program>
{
    public AccountClock Clock { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment(environment);
        builder.UseSetting("ConnectionStrings:Postgres", connection);
        builder.UseSetting("Accounts:RegistrationEnabled", registration.ToString());
        builder.UseSetting("DataProtection:KeysPath", keysPath);
        builder.UseSetting("DataProtection:CertificatePath", certificatePath);
        builder.UseSetting("DataProtection:AllowUnencryptedKeys", allowUnencryptedKeys.ToString());
        builder.UseSetting("Logging:LogLevel:Default", "None");
        builder.UseSetting("COREGRIND_PUBLIC_URL", "https://coregrind.example.invalid");
        builder.UseSetting("COREGRIND_SMTP_HOST", "127.0.0.1");
        builder.UseSetting("COREGRIND_SMTP_SECURESOCKETOPTIONS", "None");
        builder.UseSetting("COREGRIND_SMTP_AUTHENTICATE", "false");
        builder.UseSetting("COREGRIND_SMTP_MAILFROM", "sender@example.invalid");
        builder.ConfigureServices(services =>
            services.AddScoped<CoreGrind.Infrastructure.Email.ITemplatedEmailSender, TestConfirmationMail>());
        if (requireInstanceSetup)
        {
            builder.ConfigureServices(services =>
            {
                services.AddSingleton(new SetupToken(null));
                services.AddSingleton(new CoreGrind.Infrastructure.Security.InstanceEncryption(null));
            });
        }
        else
            builder.ConfigureServices(services => services.AddScoped<SetupState, RegistrationFixtureState>());
        builder.ConfigureServices(services => services.PostConfigure<CookieAuthenticationOptions>(IdentityConstants.ApplicationScheme,
            options => options.TimeProvider = Clock));
    }

    // Older account fixtures isolate registration, invitations and email confirmation from bootstrap.
    private sealed class RegistrationFixtureState(AccountDbContext db) : SetupState(db)
    {
        public override Task<bool> IsRequiredAsync(CancellationToken cancellation) => Task.FromResult(false);

        public override async Task<PublicRegistration> RegistrationAsync(CancellationToken cancellation) =>
            await Database.Users.AnyAsync(cancellation) ? PublicRegistration.Standard : PublicRegistration.FixtureFirstAccount;
    }
}

public sealed class AccountClock : TimeProvider
{
    private DateTimeOffset _now = DateTimeOffset.UtcNow;
    public override DateTimeOffset GetUtcNow() => _now;
    public void Advance(TimeSpan duration) => _now += duration;
}
