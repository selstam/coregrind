using System.Net.Http.Json;
using System.Text.Json;
using CoreGrind.Api.Accounts;
using CoreGrind.Core.Activities;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Testcontainers.PostgreSql;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class FirstWorkoutReminderEmailTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string Password = "A long test passphrase 42";

    [Fact]
    public async Task Sends_once_after_seven_days_and_not_again_after_a_restart()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await Register(rider);

        await SendDue(factory);
        Assert.False(Received(email));
        await SetRegistered(factory, owner, DateTimeOffset.UtcNow.AddDays(-7).AddHours(1));
        await SendDue(factory);
        Assert.False(Received(email));

        await SetRegistered(factory, owner, DateTimeOffset.UtcNow.AddDays(-7).AddMinutes(-1));
        await Task.WhenAll(SendDue(factory), SendDue(factory));
        Assert.True(TestConfirmationMail.TryReceiveFirstWorkoutReminder(email, out var mail));
        Assert.Equal("Alex", mail!.Values["firstName"]);
        Assert.Equal("https://coregrind.example.invalid/library", mail.Values["libraryUrl"]);
        Assert.Equal("https://coregrind.example.invalid/plans", mail.Values["plansUrl"]);
        Assert.Equal("https://coregrind.example.invalid/settings/email", mail.Values["emailSettingsUrl"]);

        await SendDue(factory);
        using var restarted = database.CreateFactory();
        await SendDue(restarted);
        Assert.False(Received(email));
    }

    [Theory]
    [InlineData("completed", "coregrind")]
    [InlineData("endedEarly", "coregrind")]
    [InlineData("completed", "fitImport")]
    public async Task Any_saved_ride_prevents_the_reminder(string status, string origin)
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await Register(rider);
        await Change(factory, async db =>
        {
            var ride = ActivityFitTests.Recording(true);
            var id = Guid.NewGuid();
            db.Activities.Add(new ActivityEntry
            {
                Id = id, UserId = owner, Name = "Ride", RecordingJson = ActivityRules.Write(ride),
                StartedAtUtc = DateTimeOffset.UtcNow, EndedAtUtc = DateTimeOffset.UtcNow,
                SavedAtUtc = DateTimeOffset.UtcNow, ActiveSeconds = 60, Status = status, Origin = origin,
                UploadHash = $"{id:N}{id:N}", FitFile = [1], SensorData = "[]",
            });
            await db.SaveChangesAsync();
        });
        await SetRegistered(factory, owner, DateTimeOffset.UtcNow.AddDays(-30));

        await SendDue(factory);

        Assert.False(Received(email));
        Assert.False(await Claimed(factory, owner));
    }

    [Fact]
    public async Task A_rider_who_deleted_a_celebrated_first_workout_gets_no_reminder()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await Register(rider);
        await Change(factory, async db =>
        {
            db.FirstWorkoutEmailClaims.Add(new() { UserId = owner, ClaimedAtUtc = DateTimeOffset.UtcNow });
            await db.SaveChangesAsync();
        });
        await SetRegistered(factory, owner, DateTimeOffset.UtcNow.AddDays(-30));

        await SendDue(factory);

        Assert.False(Received(email));
    }

    [Fact]
    public async Task Only_the_training_reminders_preference_stops_it_and_opting_out_keeps_the_claim_free()
    {
        using var factory = database.CreateFactory();
        using var optedOut = factory.CreateClient();
        using var otherCategories = factory.CreateClient();
        var (email, owner) = await Register(optedOut);
        var (otherEmail, otherOwner) = await Register(otherCategories);
        await SavePreference(optedOut, "trainingReminders", false);
        await SavePreference(otherCategories, "trainingMilestones", false);
        await SavePreference(otherCategories, "coreGrindNews", false);
        await SetRegistered(factory, owner, DateTimeOffset.UtcNow.AddDays(-8));
        await SetRegistered(factory, otherOwner, DateTimeOffset.UtcNow.AddDays(-8));

        await SendDue(factory);
        Assert.False(Received(email));
        Assert.False(await Claimed(factory, owner));
        Assert.True(Received(otherEmail));

        await SavePreference(optedOut, "trainingReminders", true);
        await SendDue(factory);
        Assert.True(Received(email));
    }

    [Fact]
    public async Task Unconfirmed_accounts_wait_until_the_address_is_confirmed()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await Register(rider);
        await SetRegistered(factory, owner, DateTimeOffset.UtcNow.AddDays(-8));
        await Change(factory, db => db.Users.Where(user => user.Id == owner)
            .ExecuteUpdateAsync(set => set.SetProperty(user => user.EmailConfirmed, false)));
        await SendDue(factory);
        Assert.False(Received(email));

        await Change(factory, db => db.Users.Where(user => user.Id == owner)
            .ExecuteUpdateAsync(set => set.SetProperty(user => user.EmailConfirmed, true)));
        await SendDue(factory);
        Assert.True(Received(email));
    }

    [Fact]
    public async Task An_existing_account_without_a_known_date_or_profile_is_reminded()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await Register(rider, completeProfile: false);
        await SetRegistered(factory, owner, null);

        await SendDue(factory);

        Assert.True(TestConfirmationMail.TryReceiveFirstWorkoutReminder(email, out var mail));
        Assert.Equal("there", mail!.Values["firstName"]);
        Assert.Equal("en", mail.Locale);
    }

    [Fact]
    public async Task Failed_delivery_is_not_repeated_and_pauses_the_run_while_a_bad_template_is_retried()
    {
        using var factory = database.CreateFactory();
        using var badTemplate = factory.CreateClient();
        using var failed = factory.CreateClient();
        using var waiting = factory.CreateClient();
        var (badEmail, badOwner) = await Register(badTemplate);
        var (failedEmail, failedOwner) = await Register(failed);
        var (waitingEmail, waitingOwner) = await Register(waiting);
        await SetRegistered(factory, badOwner, DateTimeOffset.UtcNow.AddYears(-3));
        await SetRegistered(factory, failedOwner, DateTimeOffset.UtcNow.AddYears(-2));
        await SetRegistered(factory, waitingOwner, DateTimeOffset.UtcNow.AddYears(-1));
        TestConfirmationMail.SetFirstWorkoutReminderResult(badEmail, EmailSendResult.InvalidTemplate);
        TestConfirmationMail.SetFirstWorkoutReminderResult(failedEmail, EmailSendResult.Failed);

        await SendDue(factory);
        Assert.False(await Claimed(factory, badOwner));
        Assert.True(await Claimed(factory, failedOwner));
        Assert.False(await Claimed(factory, waitingOwner));

        TestConfirmationMail.SetFirstWorkoutReminderResult(badEmail, EmailSendResult.Accepted);
        TestConfirmationMail.SetFirstWorkoutReminderResult(failedEmail, EmailSendResult.Accepted);
        await SendDue(factory);
        Assert.True(Received(badEmail));
        Assert.False(Received(failedEmail));
        Assert.True(Received(waitingEmail));
    }

    [Fact]
    public async Task Migration_dates_existing_accounts_from_their_earliest_trace()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        using var factory = database.CreateFactory(postgres.GetConnectionString());
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("20261227221226_EmailPreferences");
        var first = new DateTimeOffset(2026, 12, 1, 15, 0, 0, TimeSpan.Zero);
        foreach (var id in new[] { "signed-in", "no-trace" })
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO "AspNetUsers" ("Id", "EmailConfirmed", "PhoneNumberConfirmed", "TwoFactorEnabled",
                    "LockoutEnabled", "AccessFailedCount")
                VALUES ({id}, true, false, false, true, 0)
                """);
        db.AccountSignIns.AddRange(
            new AccountSignIn(Guid.NewGuid(), "signed-in", first.AddDays(3), "login", null, null, null, null),
            new AccountSignIn(Guid.NewGuid(), "signed-in", first, "login", null, null, null, null));
        await db.SaveChangesAsync();

        await migrator.MigrateAsync();

        var dates = await db.Users.ToDictionaryAsync(user => user.Id, user => user.RegisteredAtUtc);
        Assert.Equal(first, dates["signed-in"]);
        Assert.Null(dates["no-trace"]);
        Assert.False(db.Database.HasPendingModelChanges());
    }

    private static Task SendDue(AccountFactory factory) =>
        factory.Services.GetRequiredService<FirstWorkoutReminderMailer>().SendDueAsync(CancellationToken.None);

    private static bool Received(string email) =>
        TestConfirmationMail.TryReceiveFirstWorkoutReminder(email, out _);

    private static async Task Change(AccountFactory factory, Func<AccountDbContext, Task> change)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        await change(scope.ServiceProvider.GetRequiredService<AccountDbContext>());
    }

    private static Task SetRegistered(AccountFactory factory, string owner, DateTimeOffset? at) =>
        Change(factory, async db =>
        {
            Assert.NotNull(await db.Users.Where(user => user.Id == owner)
                .Select(user => user.RegisteredAtUtc).SingleAsync());
            await db.Users.Where(user => user.Id == owner)
                .ExecuteUpdateAsync(set => set.SetProperty(user => user.RegisteredAtUtc, at));
        });

    private static async Task<bool> Claimed(AccountFactory factory, string owner)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<AccountDbContext>()
            .FirstWorkoutReminderClaims.AnyAsync(claim => claim.UserId == owner);
    }

    private static async Task SavePreference(HttpClient rider, string category, bool enabled)
    {
        using var response = await EmailTests.Post(rider, "email-preferences", new { category, enabled });
        response.EnsureSuccessStatusCode();
    }

    private static async Task<(string Email, string Owner)> Register(HttpClient rider, bool completeProfile = true)
    {
        var email = $"{Guid.NewGuid():N}@example.invalid";
        using var registration = await EmailTests.Post(rider, "register", new
        {
            email, password = Password, confirmPassword = Password,
        });
        registration.EnsureSuccessStatusCode();
        var owner = (await registration.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        rider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
        if (!completeProfile) return (email, owner);
        using var profile = await EmailTests.Post(rider, "profile", new
        {
            expectedRevision = 0, complete = true,
            values = new { firstName = "Alex", lastName = "Rider", countryCode = "SE", ftpWatts = 200, ftpStatus = "estimated" },
        });
        profile.EnsureSuccessStatusCode();
        return (email, owner);
    }
}
