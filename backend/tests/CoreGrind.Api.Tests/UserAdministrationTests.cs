using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using CoreGrind.Api.Accounts;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Profiles;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MimeKit;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class UserAdministrationTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string AccountPath = "/api/v1/account/";
    private const string Password = "Synthetic admin test passphrase 42";
    private const string AdminEmail = "admin@example.invalid";
    private const string OriginalEmail = "rider@example.invalid";
    private const string NewEmail = "corrected@example.invalid";

    [Fact]
    public async Task Admin_can_find_edit_and_send_a_separate_reset_to_the_saved_address()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var root = database.CreateFactory();
        using var factory = root.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration(
            (_, config) => config.AddInMemoryCollection(EmailTests.Settings(listener))));
        using var admin = factory.CreateClient();
        using var rider = factory.CreateClient();
        using var visitor = factory.CreateClient();
        await Register(admin, AdminEmail);
        var id = await Register(rider, OriginalEmail);
        var path = $"users/{id}";
        var profile = new ProfileValues
        {
            FirstName = "Elsa", LastName = "Andersson", DisplayName = "Winter rider",
            CountryCode = "SE", FtpWatts = 200, FtpStatus = "known",
        };
        using var setup = await EmailTests.Post(rider, "profile", new SaveProfileRequest(0, true, profile));
        setup.EnsureSuccessStatusCode();

        var ended = DateTimeOffset.UtcNow.AddDays(-1);
        var avatarVersion = Guid.NewGuid();
        var avatarImage = AvatarPng.Encode(new byte[AvatarPng.PixelBytes]);
        string obsoleteToken;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            var identity = scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>();
            obsoleteToken = await identity.GeneratePasswordResetTokenAsync((await identity.FindByIdAsync(id))!);
            await db.AccountSignIns.Where(row => row.UserId == id).ExecuteDeleteAsync();
            db.ProfileAvatars.Add(new ProfileAvatar { UserId = id, Version = avatarVersion, Image = avatarImage });
            db.Activities.AddRange(
                new ActivityEntry { Id = Guid.NewGuid(), UserId = id, Name = "Private interval ride",
                    Notes = "Owner-only notes", RecordingJson = "{}", Status = "completed", EndedAtUtc = ended },
                new ActivityEntry { Id = Guid.NewGuid(), UserId = id, Name = "Ended early",
                    RecordingJson = "{}", Status = "endedEarly", EndedAtUtc = ended.AddHours(1) });
            db.Users.AddRange(Enumerable.Range(1, 26).Select(index => new AccountUser
            {
                Email = $"page-rider-{index:D2}@example.invalid",
                NormalizedEmail = $"PAGE-RIDER-{index:D2}@EXAMPLE.INVALID",
            }));
            await db.SaveChangesAsync();
        }

        object Edit(string email) => new
        {
            firstName = "Elin", lastName = "Andersson", displayName = "Winter rider",
            email, expectedEmail = OriginalEmail, profileRevision = 1,
        };
        using var anonymous = await visitor.GetAsync(AccountPath + "users");
        using var forbidden = await rider.GetAsync(AccountPath + path);
        using var forbiddenEdit = await EmailTests.Post(rider, path, Edit(NewEmail));
        using var forbiddenReset = await EmailTests.Post(rider, path + "/password-reset", new { expectedEmail = OriginalEmail });
        using var missingCsrf = await admin.PostAsJsonAsync(AccountPath + path, Edit(NewEmail));
        using var missingResetCsrf = await admin.PostAsJsonAsync(AccountPath + path + "/password-reset", new { expectedEmail = OriginalEmail });
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenEdit.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenReset.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, missingCsrf.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, missingResetCsrf.StatusCode);

        using var list = await admin.GetAsync(AccountPath + "users?search=elsa%20ANDERSSON");
        list.EnsureSuccessStatusCode();
        Assert.True(list.Headers.CacheControl?.NoStore);
        var roster = await list.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(28, roster.GetProperty("totalCount").GetInt32());
        Assert.Equal(1, roster.GetProperty("matchingCount").GetInt32());
        Assert.Equal(1, roster.GetProperty("totalPages").GetInt32());
        var row = Assert.Single(roster.GetProperty("users").EnumerateArray());
        Assert.Equal(id, row.GetProperty("id").GetString());
        Assert.Equal(OriginalEmail, row.GetProperty("email").GetString());
        Assert.True(row.GetProperty("lastSignedInAtUtc").GetDateTimeOffset() > ended);
        var ride = row.GetProperty("lastWorkout");
        Assert.Equal("Private interval ride", ride.GetProperty("name").GetString());
        Assert.InRange((ride.GetProperty("endedAtUtc").GetDateTimeOffset() - ended).Duration(), TimeSpan.Zero, TimeSpan.FromMilliseconds(1));
        Assert.DoesNotContain("Owner-only notes", row.GetRawText());
        var avatarUrl = row.GetProperty("avatarUrl").GetString();
        Assert.Equal(AccountPath + path + $"/avatar/{avatarVersion:D}", avatarUrl);
        using var avatar = await admin.GetAsync(avatarUrl);
        avatar.EnsureSuccessStatusCode();
        Assert.True(avatar.Headers.CacheControl?.NoStore);
        Assert.Equal("image/png", avatar.Content.Headers.ContentType?.MediaType);
        Assert.Equal(avatarImage, await avatar.Content.ReadAsByteArrayAsync());
        using var anonymousAvatar = await visitor.GetAsync(avatarUrl);
        using var forbiddenAvatar = await rider.GetAsync(avatarUrl);
        using var missingAvatar = await admin.GetAsync(AccountPath + path + $"/avatar/{Guid.NewGuid():D}");
        Assert.Equal(HttpStatusCode.Unauthorized, anonymousAvatar.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenAvatar.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, missingAvatar.StatusCode);
        var display = await admin.GetFromJsonAsync<JsonElement>(AccountPath + "users?search=winter");
        Assert.Equal(id, Assert.Single(display.GetProperty("users").EnumerateArray()).GetProperty("id").GetString());
        var literal = await admin.GetFromJsonAsync<JsonElement>(AccountPath + "users?search=%25");
        Assert.Empty(literal.GetProperty("users").EnumerateArray());
        var firstPage = await admin.GetFromJsonAsync<JsonElement>(AccountPath + "users?search=PAGE-RIDER");
        var secondPage = await admin.GetFromJsonAsync<JsonElement>(AccountPath + "users?search=PAGE-RIDER&page=2");
        var sortedPage = await admin.GetFromJsonAsync<JsonElement>(AccountPath + "users?search=PAGE-RIDER&sort=emailDesc");
        var workoutAsc = await admin.GetFromJsonAsync<JsonElement>(AccountPath + "users?sort=workoutAsc");
        var workoutDesc = await admin.GetFromJsonAsync<JsonElement>(AccountPath + "users?sort=workoutDesc");
        Assert.Equal(25, firstPage.GetProperty("users").GetArrayLength());
        Assert.True(firstPage.GetProperty("hasNextPage").GetBoolean());
        Assert.Equal(28, firstPage.GetProperty("totalCount").GetInt32());
        Assert.Equal(26, firstPage.GetProperty("matchingCount").GetInt32());
        Assert.Equal(2, secondPage.GetProperty("totalPages").GetInt32());
        var remaining = Assert.Single(secondPage.GetProperty("users").EnumerateArray());
        Assert.Equal(JsonValueKind.Null, remaining.GetProperty("lastSignedInAtUtc").ValueKind);
        Assert.Equal(JsonValueKind.Null, remaining.GetProperty("lastWorkout").ValueKind);
        Assert.Equal(JsonValueKind.Null, remaining.GetProperty("avatarUrl").ValueKind);
        Assert.False(secondPage.GetProperty("hasNextPage").GetBoolean());
        Assert.EndsWith("page-rider-26@example.invalid", sortedPage.GetProperty("users")[0].GetProperty("email").GetString());
        Assert.Equal(id, workoutAsc.GetProperty("users")[0].GetProperty("id").GetString());
        Assert.Equal(id, workoutDesc.GetProperty("users")[0].GetProperty("id").GetString());
        Assert.Equal(JsonValueKind.Null, workoutAsc.GetProperty("users")[1].GetProperty("lastWorkout").ValueKind);
        using var invalidSort = await admin.GetAsync(AccountPath + "users?sort=unsafe");
        Assert.Equal(HttpStatusCode.BadRequest, invalidSort.StatusCode);

        using var duplicate = await EmailTests.Post(admin, path, Edit(AdminEmail.ToUpperInvariant()));
        Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);
        var before = (await admin.GetFromJsonAsync<JsonElement>(AccountPath + path)).GetProperty("user");
        Assert.Equal("Elsa", before.GetProperty("firstName").GetString());
        using var saved = await EmailTests.Post(admin, path, Edit(NewEmail));
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        Assert.False(listener.Pending());
        using var staleEdit = await EmailTests.Post(admin, path, Edit("stale@example.invalid"));
        Assert.Equal(HttpStatusCode.Conflict, staleEdit.StatusCode);
        var after = (await admin.GetFromJsonAsync<JsonElement>(AccountPath + path)).GetProperty("user");
        Assert.Equal("Elin", after.GetProperty("firstName").GetString());
        Assert.Equal(NewEmail, after.GetProperty("email").GetString());
        Assert.Equal(2, after.GetProperty("profileRevision").GetInt32());
        using var oldSession = await rider.GetAsync(AccountPath + "session");
        Assert.Equal(HttpStatusCode.Unauthorized, oldSession.StatusCode);
        using var oldAddress = await EmailTests.Post(rider, "login", new { email = OriginalEmail, password = Password });
        Assert.Equal(HttpStatusCode.Unauthorized, oldAddress.StatusCode);
        using var newAddress = await EmailTests.Post(rider, "login", new { email = NewEmail, password = Password });
        Assert.Equal(HttpStatusCode.OK, newAddress.StatusCode);
        var riderProfile = await rider.GetFromJsonAsync<ProfileResponse>(AccountPath + "profile");
        Assert.Equal(profile with { FirstName = "Elin", ErgForTargets = true, AutoPause = false,
            ShowCheerAnimation = true, IntervalChangeSounds = true,
            WorkoutMessageSize = ProfileRules.DefaultWorkoutMessageSize,
            WorkoutMetricSize = ProfileRules.DefaultWorkoutMetricSize, ErgOffsetSeconds = 0, BluetoothDebugEnabled = false,
            AccountVisibility = ProfileRules.PublicVisibility }, riderProfile!.Values);
        using var staleReset = await EmailTests.Post(admin, path + "/password-reset", new { expectedEmail = OriginalEmail });
        Assert.Equal(HttpStatusCode.Conflict, staleReset.StatusCode);
        Assert.False(listener.Pending());

        const string replacement = "New synthetic admin reset password 73";
        Task<HttpResponseMessage> Reset(string token) => EmailTests.Post(visitor, "reset-password",
            new { account = id, token, newPassword = replacement, confirmPassword = replacement });
        using var obsolete = await Reset(WebEncoders.Base64UrlEncode(Encoding.UTF8.GetBytes(obsoleteToken)));
        Assert.Equal(HttpStatusCode.BadRequest, obsolete.StatusCode);
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var receipt = EmailTests.Receive(listener, NewEmail, deadline.Token);
        using var send = await EmailTests.Post(admin, path + "/password-reset", new { expectedEmail = NewEmail });
        Assert.Equal(HttpStatusCode.NoContent, send.StatusCode);
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes(await receipt));
        using var message = await MimeMessage.LoadAsync(stream, deadline.Token);
        Assert.Equal("Reset your CoreGrind password", message.Subject);
        var link = new Uri(Regex.Match(message.TextBody!, @"https://\S+").Value);
        var token = QueryHelpers.ParseQuery(link.Fragment[1..])["token"].ToString();
        using var reset = await Reset(token);
        Assert.Equal(HttpStatusCode.NoContent, reset.StatusCode);
        using var replay = await Reset(token);
        Assert.Equal(HttpStatusCode.BadRequest, replay.StatusCode);
    }

    private static async Task<string> Register(HttpClient client, string email)
    {
        using var created = await EmailTests.Post(client, "register",
            new { email, password = Password, confirmPassword = Password });
        created.EnsureSuccessStatusCode();
        return (await created.Content.ReadFromJsonAsync<SessionResponse>())!.Id;
    }
}

[Trait("Category", "Postgres")]
public sealed class LastSignInMigrationTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    [Fact]
    public async Task Upgrade_backfills_the_latest_event_and_preserves_a_newer_foreground_timestamp()
    {
        using var factory = database.CreateFactory();
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var migrator = db.GetService<IMigrator>();
        const string previous = "20261207214537_AddRevokedBrowserSessions";
        await migrator.MigrateAsync(previous);
        var account = new AccountUser();
        var noHistory = new AccountUser();
        var latest = new DateTimeOffset(2026, 12, 1, 15, 0, 0, TimeSpan.Zero);
        var foreground = latest.AddHours(1);
        // The current user model has columns that this older schema does not.
        foreach (var id in new[] { account.Id, noHistory.Id })
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO "AspNetUsers" ("Id", "EmailConfirmed", "PhoneNumberConfirmed", "TwoFactorEnabled",
                    "LockoutEnabled", "AccessFailedCount")
                VALUES ({id}, false, false, false, false, 0)
                """);
        db.AccountSignIns.AddRange(
            new AccountSignIn(Guid.NewGuid(), account.Id, latest.AddDays(-1), "login", null, null, null, null),
            new AccountSignIn(Guid.NewGuid(), account.Id, latest, "login", null, null, null, null));
        await db.SaveChangesAsync();
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO account_last_active (user_id, last_active_at_utc)
            VALUES ({account.Id}, {foreground}), ({noHistory.Id}, {foreground})
            """);

        await migrator.MigrateAsync();
        var accounts = await db.AccountActivity.ToDictionaryAsync(row => row.UserId);
        Assert.Equal(latest, accounts[account.Id].LastSignedInAtUtc);
        Assert.Equal(foreground, accounts[account.Id].LastActiveAtUtc);
        Assert.Null(accounts[noHistory.Id].LastSignedInAtUtc);
    }
}
