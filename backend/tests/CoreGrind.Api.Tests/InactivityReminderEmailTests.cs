using System.Net.Http.Json;
using System.Text.Json;
using CoreGrind.Api.Accounts;
using CoreGrind.Core.Activities;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class InactivityReminderEmailTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string Password = "A long test passphrase 42";

    [Fact]
    public async Task Sends_after_thirty_days_without_a_visit_or_a_ride()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await Register(rider);
        await AddRide(factory, owner, 40, "CoreGrind - Hisingen", new DateOnly(2026, 11, 14));
        await SetVisit(factory, owner, 29);
        await SendDue(factory);
        Assert.False(Received(email));

        await SetVisit(factory, owner, 31);
        await Task.WhenAll(SendDue(factory), SendDue(factory));
        Assert.True(TestConfirmationMail.TryReceiveInactivityReminder(email, out var mail));
        Assert.Equal("Alex", mail!.Values["firstName"]);
        Assert.Equal("Your last ride was Hisingen on 14 November 2026.", mail.Values["lastRideLine"]);
        Assert.Equal("https://coregrind.example.invalid/library", mail.Values["libraryUrl"]);
        Assert.Equal("https://coregrind.example.invalid/calendar", mail.Values["calendarUrl"]);
        Assert.Equal("https://coregrind.example.invalid/settings/email", mail.Values["emailSettingsUrl"]);

        using var restarted = database.CreateFactory();
        await SendDue(restarted);
        Assert.False(Received(email));
    }

    [Fact]
    public async Task A_recent_ride_resets_the_clock_even_without_a_recorded_visit()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await Register(rider);
        await SetVisit(factory, owner, 60);
        await AddRide(factory, owner, 29);

        await SendDue(factory);

        Assert.False(Received(email));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Stops_after_three_in_a_row_and_starts_again_when_the_rider_returns(bool returnsWithVisit)
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await Register(rider);
        await AddRide(factory, owner, 300);
        await SetVisit(factory, owner, 300);

        for (var sent = 1; sent <= 3; sent++)
        {
            await SendDue(factory);
            Assert.True(Received(email));
            Assert.Equal(sent, (await Reminder(factory, owner))!.SentCount);
            await SetLastSent(factory, owner, 29);
            await SendDue(factory);
            Assert.False(Received(email));
            await SetLastSent(factory, owner, 90);
        }
        await SendDue(factory);
        Assert.False(Received(email));

        if (returnsWithVisit) await SetVisit(factory, owner, 31);
        else await AddRide(factory, owner, 31);
        await SendDue(factory);
        Assert.True(Received(email));
        Assert.Equal(1, (await Reminder(factory, owner))!.SentCount);
    }

    [Fact]
    public async Task Riders_without_a_ride_wait_for_thirty_days_after_the_first_workout_reminder()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await Register(rider, completeProfile: false);
        await SetVisit(factory, owner, 60);
        await SendDue(factory);
        Assert.False(Received(email));

        await factory.Services.GetRequiredService<FirstWorkoutReminderMailer>().SendDueAsync(CancellationToken.None);
        Assert.True(TestConfirmationMail.TryReceiveFirstWorkoutReminder(email, out _));
        await SendDue(factory);
        Assert.False(Received(email));

        await Change(factory, db => db.FirstWorkoutReminderClaims.Where(claim => claim.UserId == owner)
            .ExecuteUpdateAsync(set => set.SetProperty(claim => claim.ClaimedAtUtc, DateTimeOffset.UtcNow.AddDays(-31))));
        await SendDue(factory);
        Assert.True(TestConfirmationMail.TryReceiveInactivityReminder(email, out var mail));
        Assert.Equal("there", mail!.Values["firstName"]);
        Assert.Equal("You haven’t saved a ride yet, so your next one will be your first.", mail.Values["lastRideLine"]);
    }

    [Fact]
    public async Task Opted_out_and_unconfirmed_riders_get_nothing()
    {
        using var factory = database.CreateFactory();
        using var optedOut = factory.CreateClient();
        using var unconfirmed = factory.CreateClient();
        var (email, owner) = await Register(optedOut);
        var (unconfirmedEmail, unconfirmedOwner) = await Register(unconfirmed);
        using (var saved = await EmailTests.Post(optedOut, "email-preferences",
            new { category = "trainingReminders", enabled = false })) saved.EnsureSuccessStatusCode();
        foreach (var id in new[] { owner, unconfirmedOwner })
        {
            await AddRide(factory, id, 60);
            await SetVisit(factory, id, 60);
        }
        await Change(factory, db => db.Users.Where(user => user.Id == unconfirmedOwner)
            .ExecuteUpdateAsync(set => set.SetProperty(user => user.EmailConfirmed, false)));

        await SendDue(factory);

        Assert.False(Received(email));
        Assert.False(Received(unconfirmedEmail));
        Assert.Null(await Reminder(factory, owner));
        Assert.Null(await Reminder(factory, unconfirmedOwner));
    }

    [Fact]
    public async Task Failed_delivery_waits_for_the_next_interval_while_a_bad_template_restores_the_count()
    {
        using var factory = database.CreateFactory();
        using var badTemplate = factory.CreateClient();
        using var failed = factory.CreateClient();
        var (badEmail, badOwner) = await Register(badTemplate);
        var (failedEmail, failedOwner) = await Register(failed);
        await AddRide(factory, badOwner, 200);
        await SetVisit(factory, badOwner, 200);
        await SendDue(factory);
        Assert.True(Received(badEmail));
        await SetLastSent(factory, badOwner, 31);
        var before = await Reminder(factory, badOwner);
        await AddRide(factory, failedOwner, 100);
        await SetVisit(factory, failedOwner, 100);
        TestConfirmationMail.SetInactivityReminderResult(badEmail, EmailSendResult.InvalidTemplate);
        TestConfirmationMail.SetInactivityReminderResult(failedEmail, EmailSendResult.Failed);

        await SendDue(factory);
        var after = await Reminder(factory, badOwner);
        Assert.Equal(before!.LastSentAtUtc, after!.LastSentAtUtc);
        Assert.Equal(1, after.SentCount);
        Assert.Equal(1, (await Reminder(factory, failedOwner))!.SentCount);

        TestConfirmationMail.SetInactivityReminderResult(badEmail, EmailSendResult.Accepted);
        TestConfirmationMail.SetInactivityReminderResult(failedEmail, EmailSendResult.Accepted);
        await SendDue(factory);
        Assert.True(Received(badEmail));
        Assert.Equal(2, (await Reminder(factory, badOwner))!.SentCount);
        Assert.False(Received(failedEmail));
    }

    private static Task SendDue(AccountFactory factory) =>
        factory.Services.GetRequiredService<InactivityReminderMailer>().SendDueAsync(CancellationToken.None);

    private static bool Received(string email) => TestConfirmationMail.TryReceiveInactivityReminder(email, out _);

    private static async Task Change(AccountFactory factory, Func<AccountDbContext, Task> change)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        await change(scope.ServiceProvider.GetRequiredService<AccountDbContext>());
    }

    // Also ages the registration, so that only visits, rides and earlier reminders decide.
    private static Task SetVisit(AccountFactory factory, string owner, int daysAgo) =>
        Change(factory, async db =>
        {
            Assert.Equal(1, await db.AccountActivity.Where(row => row.UserId == owner).ExecuteUpdateAsync(set => set
                .SetProperty(row => row.LastActiveAtUtc, DateTimeOffset.UtcNow.AddDays(-daysAgo))));
            await db.Users.Where(user => user.Id == owner).ExecuteUpdateAsync(set => set
                .SetProperty(user => user.RegisteredAtUtc, DateTimeOffset.UtcNow.AddYears(-1)));
        });

    private static Task SetLastSent(AccountFactory factory, string owner, int daysAgo) =>
        Change(factory, db => db.InactivityReminders.Where(row => row.UserId == owner)
            .ExecuteUpdateAsync(set => set.SetProperty(row => row.LastSentAtUtc, DateTimeOffset.UtcNow.AddDays(-daysAgo))));

    private static async Task<InactivityReminder?> Reminder(AccountFactory factory, string owner)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<AccountDbContext>().InactivityReminders.AsNoTracking()
            .SingleOrDefaultAsync(row => row.UserId == owner);
    }

    private static Task AddRide(AccountFactory factory, string owner, int daysAgo, string name = "Ride",
        DateOnly? localDate = null) => Change(factory, async db =>
    {
        var id = Guid.NewGuid();
        var at = DateTimeOffset.UtcNow.AddDays(-daysAgo);
        db.Activities.Add(new ActivityEntry
        {
            Id = id, UserId = owner, Name = name, RecordingJson = ActivityRules.Write(ActivityFitTests.Recording(true)),
            StartedAtUtc = at, EndedAtUtc = at, SavedAtUtc = at, LocalStartDate = localDate, ActiveSeconds = 60,
            Status = "completed", UploadHash = $"{id:N}{id:N}", FitFile = [1], SensorData = "[]",
        });
        await db.SaveChangesAsync();
    });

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
        if (completeProfile)
        {
            using var profile = await EmailTests.Post(rider, "profile", new
            {
                expectedRevision = 0, complete = true,
                values = new { firstName = "Alex", lastName = "Rider", countryCode = "SE", ftpWatts = 200, ftpStatus = "estimated" },
            });
            profile.EnsureSuccessStatusCode();
        }
        return (email, owner);
    }
}
