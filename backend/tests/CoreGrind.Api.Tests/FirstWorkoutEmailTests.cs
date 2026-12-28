using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Workouts;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class FirstWorkoutEmailTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string Password = "A long test passphrase 42";
    private const string ActivityPath = "/api/v1/activities";

    [Fact]
    public async Task Opted_out_rider_gets_no_email_or_claim_and_can_receive_after_opt_in()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await RegisterAndCompleteProfile(rider);
        Assert.Equal(HttpStatusCode.OK, (await SaveEmailPreference(rider, "trainingMilestones", false)).StatusCode);

        var optedOutRide = StructuredRide(owner, "Opted out workout");
        Assert.Equal(HttpStatusCode.OK, await Sync(rider, optedOutRide));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        using var barrierRider = factory.CreateClient();
        var (barrierEmail, barrierOwner) = await RegisterAndCompleteProfile(barrierRider);
        Assert.Equal(HttpStatusCode.OK, await Sync(barrierRider, StructuredRide(barrierOwner, "Queue barrier")));
        _ = await TestConfirmationMail.ReceiveFirstWorkoutAsync(barrierEmail, timeout.Token);
        await using (var scope = factory.Services.CreateAsyncScope())
            Assert.False(await scope.ServiceProvider.GetRequiredService<AccountDbContext>().FirstWorkoutEmailClaims
                .AnyAsync(claim => claim.UserId == owner));
        Assert.False(TestConfirmationMail.TryReceiveFirstWorkout(email, out _));

        Assert.Equal(HttpStatusCode.OK, (await SaveEmailPreference(rider, "trainingMilestones", true)).StatusCode);
        var optedInRide = StructuredRide(owner, "Opted in workout");
        Assert.Equal(HttpStatusCode.OK, await Sync(rider, optedInRide));
        var mail = await TestConfirmationMail.ReceiveFirstWorkoutAsync(email, timeout.Token);
        Assert.Equal($"https://coregrind.example.invalid/rides/{optedInRide.Id:D}", mail.Values["activityUrl"]);
    }

    [Fact]
    public async Task Other_optional_preferences_do_not_suppress_first_workout_and_preferences_are_isolated()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var optedOutRider = factory.CreateClient();
        var (email, owner) = await RegisterAndCompleteProfile(rider);
        var (optedOutEmail, optedOutOwner) = await RegisterAndCompleteProfile(optedOutRider);
        Assert.Equal(HttpStatusCode.OK, (await SaveEmailPreference(rider, "trainingReminders", false)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await SaveEmailPreference(rider, "coreGrindNews", false)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await SaveEmailPreference(optedOutRider, "trainingMilestones", false)).StatusCode);

        Assert.Equal(HttpStatusCode.OK, await Sync(rider, StructuredRide(owner, "Other categories disabled")));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        Assert.Equal(EmailTemplateKeys.FirstWorkout,
            (await TestConfirmationMail.ReceiveFirstWorkoutAsync(email, timeout.Token)).Key);

        Assert.Equal(HttpStatusCode.OK, await Sync(optedOutRider,
            StructuredRide(optedOutOwner, "Milestones disabled")));
        using var barrierRider = factory.CreateClient();
        var (barrierEmail, barrierOwner) = await RegisterAndCompleteProfile(barrierRider);
        Assert.Equal(HttpStatusCode.OK, await Sync(barrierRider, StructuredRide(barrierOwner, "Queue barrier")));
        _ = await TestConfirmationMail.ReceiveFirstWorkoutAsync(barrierEmail, timeout.Token);
        await using (var scope = factory.Services.CreateAsyncScope())
            Assert.False(await scope.ServiceProvider.GetRequiredService<AccountDbContext>().FirstWorkoutEmailClaims
                .AnyAsync(claim => claim.UserId == optedOutOwner));
        Assert.False(TestConfirmationMail.TryReceiveFirstWorkout(optedOutEmail, out _));
    }

    [Fact]
    public async Task Sends_once_with_activity_values_and_keeps_claim_across_a_fresh_factory()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await RegisterAndCompleteProfile(rider);

        var first = StructuredRide(owner, "First structured workout");
        Assert.Equal(HttpStatusCode.OK, await Sync(rider, first));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var mail = await TestConfirmationMail.ReceiveFirstWorkoutAsync(email, timeout.Token);
        Assert.Equal(EmailTemplateKeys.FirstWorkout, mail.Key);
        Assert.Equal("Alex", mail.Values["firstName"]);
        Assert.Equal("First structured workout", mail.Values["workoutName"]);
        Assert.Equal("1:00", mail.Values["duration"]);
        Assert.Equal("200 W", mail.Values["averagePower"]);
        Assert.Equal("200 W", mail.Values["normalizedPower"]);
        Assert.Equal("1.00", mail.Values["intensityFactor"]);
        Assert.Equal("2", mail.Values["tss"]);
        Assert.Equal($"https://coregrind.example.invalid/rides/{first.Id:D}", mail.Values["activityUrl"]);
        Assert.Equal("https://coregrind.example.invalid/performance", mail.Values["performanceUrl"]);

        Assert.Equal(HttpStatusCode.OK, await Sync(rider, StructuredRide(owner, "Second structured workout")));
        Assert.Equal(HttpStatusCode.OK, await Sync(rider, first));
        using var barrierRider = factory.CreateClient();
        var (barrierEmail, barrierOwner) = await RegisterAndCompleteProfile(barrierRider);
        Assert.Equal(HttpStatusCode.OK, await Sync(barrierRider, StructuredRide(barrierOwner, "Queue barrier")));
        _ = await TestConfirmationMail.ReceiveFirstWorkoutAsync(barrierEmail, timeout.Token);
        Assert.False(TestConfirmationMail.TryReceiveFirstWorkout(email, out _));

        using var secondFactory = database.CreateFactory();
        using var secondRider = secondFactory.CreateClient();
        using var login = await EmailTests.Post(secondRider, "login", new { email, password = Password });
        login.EnsureSuccessStatusCode();
        secondRider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
        Assert.Equal(HttpStatusCode.OK, await Sync(secondRider, StructuredRide(owner, "Another workout")));
        using var secondBarrierRider = secondFactory.CreateClient();
        var (secondBarrierEmail, secondBarrierOwner) = await RegisterAndCompleteProfile(secondBarrierRider);
        Assert.Equal(HttpStatusCode.OK, await Sync(secondBarrierRider, StructuredRide(secondBarrierOwner, "Queue barrier")));
        _ = await TestConfirmationMail.ReceiveFirstWorkoutAsync(secondBarrierEmail, timeout.Token);
        Assert.False(TestConfirmationMail.TryReceiveFirstWorkout(email, out _));
    }

    [Fact]
    public async Task Concurrent_qualifying_syncs_claim_one_email_and_existing_riders_can_receive_it()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await RegisterAndCompleteProfile(rider);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var old = StructuredRide(owner, "Older workout");
            scope.ServiceProvider.GetRequiredService<AccountDbContext>().Activities.Add(new ActivityEntry
            {
                Id = old.Id, UserId = owner, Name = old.Name, RecordingJson = ActivityRules.Write(old),
                StartedAtUtc = old.Snapshot.StartedAtUtc!.Value, EndedAtUtc = old.Snapshot.EndedAtUtc!.Value,
                SavedAtUtc = old.Snapshot.EndedAtUtc!.Value, ActiveSeconds = old.Snapshot.ActiveSeconds,
                Status = old.Snapshot.Status, UploadHash = ActivityRules.UploadHash(old), FitFile = [1],
                SensorData = "[]",
            });
            await scope.ServiceProvider.GetRequiredService<AccountDbContext>().SaveChangesAsync();
        }

        var one = StructuredRide(owner, "Concurrent one");
        var two = StructuredRide(owner, "Concurrent two");
        using var concurrentRider = factory.CreateClient();
        using var login = await EmailTests.Post(concurrentRider, "login", new { email, password = Password });
        login.EnsureSuccessStatusCode();
        concurrentRider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
        var results = await Task.WhenAll(Sync(rider, one), Sync(concurrentRider, two));
        Assert.All(results, status => Assert.Equal(HttpStatusCode.OK, status));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var sent = await TestConfirmationMail.ReceiveFirstWorkoutAsync(email, timeout.Token);
        Assert.Equal(EmailTemplateKeys.FirstWorkout, sent.Key);
        await WaitUntil(async () =>
        {
            await using var scope = factory.Services.CreateAsyncScope();
            return await scope.ServiceProvider.GetRequiredService<AccountDbContext>().FirstWorkoutEmailClaims
                .CountAsync(claim => claim.UserId == owner) == 1;
        });
        using var barrierRider = factory.CreateClient();
        var (barrierEmail, barrierOwner) = await RegisterAndCompleteProfile(barrierRider);
        Assert.Equal(HttpStatusCode.OK, await Sync(barrierRider, StructuredRide(barrierOwner, "Queue barrier")));
        _ = await TestConfirmationMail.ReceiveFirstWorkoutAsync(barrierEmail, timeout.Token);
        Assert.False(TestConfirmationMail.TryReceiveFirstWorkout(email, out _));
    }

    [Fact]
    public async Task Missing_power_and_ftp_are_rendered_as_unavailable()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await RegisterAndCompleteProfile(rider);
        var ride = StructuredRide(owner, "No power data");
        ride = ride with
        {
            Telemetry = null,
            Snapshot = ride.Snapshot with { FtpWatts = null },
        };

        Assert.Equal(HttpStatusCode.OK, await Sync(rider, ride));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var mail = await TestConfirmationMail.ReceiveFirstWorkoutAsync(email, timeout.Token);
        Assert.Equal("Not available", mail.Values["averagePower"]);
        Assert.Equal("Not available", mail.Values["normalizedPower"]);
        Assert.Equal("Not available", mail.Values["intensityFactor"]);
        Assert.Equal("Not available", mail.Values["tss"]);
    }

    [Fact]
    public async Task Virtual_power_does_not_consume_the_claim_or_get_reported_as_measured()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await RegisterAndCompleteProfile(rider);
        var virtualRide = StructuredRide(owner, "Simulated workout");
        virtualRide = virtualRide with
        {
            Telemetry = virtualRide.Telemetry! with
            {
                Sources = [virtualRide.Telemetry.Sources.Single() with { Kind = "virtual" }],
            },
        };

        Assert.Equal(HttpStatusCode.OK, await Sync(rider, virtualRide));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        using var barrierRider = factory.CreateClient();
        var (barrierEmail, barrierOwner) = await RegisterAndCompleteProfile(barrierRider);
        Assert.Equal(HttpStatusCode.OK, await Sync(barrierRider, StructuredRide(barrierOwner, "Queue barrier")));
        _ = await TestConfirmationMail.ReceiveFirstWorkoutAsync(barrierEmail, timeout.Token);
        await using (var scope = factory.Services.CreateAsyncScope())
            Assert.False(await scope.ServiceProvider.GetRequiredService<AccountDbContext>().FirstWorkoutEmailClaims
                .AnyAsync(claim => claim.UserId == owner));
        Assert.False(TestConfirmationMail.TryReceiveFirstWorkout(email, out _));

        var physicalRide = StructuredRide(owner, "First real workout");
        Assert.Equal(HttpStatusCode.OK, await Sync(rider, physicalRide));
        var mail = await TestConfirmationMail.ReceiveFirstWorkoutAsync(email, timeout.Token);
        Assert.Equal($"https://coregrind.example.invalid/rides/{physicalRide.Id:D}", mail.Values["activityUrl"]);
        Assert.Equal("200 W", mail.Values["averagePower"]);
    }

    [Fact]
    public async Task Excluded_rides_and_unconfirmed_accounts_do_not_claim_but_ramp_end_qualifies()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await RegisterAndCompleteProfile(rider);
        var baseRide = StructuredRide(owner, "Workout");
        var freeRide = baseRide with { Snapshot = baseRide.Snapshot with { Workout = null, WorkoutId = null, WorkoutRevision = null } };
        var endedEarly = baseRide with
        {
            Id = Guid.NewGuid(), Snapshot = baseRide.Snapshot with
            {
                Id = Guid.NewGuid(), Status = "endedEarly", RampEnd = null,
                Events = [new("start", 0, baseRide.Snapshot.StartedAtUtc!.Value), new("endEarly", 59, baseRide.Snapshot.EndedAtUtc!.Value)],
            },
        };
        endedEarly = endedEarly with { Snapshot = endedEarly.Snapshot with { Id = endedEarly.Id } };
        var imported = baseRide with
        {
            Import = new ActivityImport("fit", new string('a', 64), null),
            Snapshot = baseRide.Snapshot with { Workout = null, WorkoutId = null, WorkoutRevision = null },
        };
        Assert.Equal(HttpStatusCode.OK, await Sync(rider, freeRide));
        Assert.Equal(HttpStatusCode.OK, await Sync(rider, endedEarly));
        Assert.Equal(HttpStatusCode.BadRequest, await Sync(rider, imported));

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var user = await scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>().FindByIdAsync(owner);
            user!.EmailConfirmed = false;
            await scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>().UpdateAsync(user);
        }
        var unconfirmed = StructuredRide(owner, "Unconfirmed workout");
        Assert.Equal(HttpStatusCode.OK, await Sync(rider, unconfirmed));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        using var unconfirmedBarrier = factory.CreateClient();
        var (unconfirmedBarrierEmail, unconfirmedBarrierOwner) = await RegisterAndCompleteProfile(unconfirmedBarrier);
        Assert.Equal(HttpStatusCode.OK, await Sync(unconfirmedBarrier,
            StructuredRide(unconfirmedBarrierOwner, "Queue barrier")));
        _ = await TestConfirmationMail.ReceiveFirstWorkoutAsync(unconfirmedBarrierEmail, timeout.Token);
        await using (var scope = factory.Services.CreateAsyncScope())
            Assert.False(await scope.ServiceProvider.GetRequiredService<AccountDbContext>().FirstWorkoutEmailClaims
                .AnyAsync(claim => claim.UserId == owner));
        Assert.False(TestConfirmationMail.TryReceiveFirstWorkout(email, out _));
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var user = await scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>().FindByIdAsync(owner);
            user!.EmailConfirmed = true;
            await scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>().UpdateAsync(user);
        }

        var rampEndId = Guid.NewGuid();
        var rampWorkout = baseRide.Snapshot.Workout! with
        {
            Sequence =
            [
                new WorkoutStep { Id = "00000000-0000-4000-8000-000000000001", Type = "steady", Name = "Warm up", DurationSeconds = 30, Power = new("watts", Target: 100) },
                .. Enumerable.Range(2, 28).Select(index => new WorkoutStep
                {
                    Id = $"00000000-0000-4000-8000-{index:D12}", Type = "steady", Name = "Ramp step",
                    DurationSeconds = 2, Power = new("watts", Target: 150 + index),
                }),
            ],
            CoreGrindFtpTest = new FtpTestProtocol("ftp-ramp", 1,
                Enumerable.Range(2, 28).Select(index => $"00000000-0000-4000-8000-{index:D12}").ToArray(), true),
        };
        var rampEnd = baseRide with
        {
            Id = rampEndId,
            Telemetry = baseRide.Telemetry! with { Samples = baseRide.Telemetry.Samples.Where(sample => sample.ActiveSeconds <= 59).ToArray() },
            Snapshot = baseRide.Snapshot with
            {
                Id = rampEndId, Status = "endedEarly", RampEnd = new RampEnd(59, "pedalStop"),
                ActiveSeconds = 59,
                Workout = rampWorkout,
                Events = [new("start", 0, baseRide.Snapshot.StartedAtUtc!.Value), new("endEarly", 59, baseRide.Snapshot.EndedAtUtc!.Value)],
            },
        };
        Assert.Equal(HttpStatusCode.OK, await Sync(rider, rampEnd));
        var rampEmail = await TestConfirmationMail.ReceiveFirstWorkoutAsync(email, timeout.Token);
        Assert.Equal($"https://coregrind.example.invalid/rides/{rampEnd.Id:D}", rampEmail.Values["activityUrl"]);
    }

    [Fact]
    public async Task Missing_template_releases_claim_and_delivery_failure_keeps_it()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        var (email, owner) = await RegisterAndCompleteProfile(rider);
        await using (var scope = factory.Services.CreateAsyncScope())
            await scope.ServiceProvider.GetRequiredService<AccountDbContext>().EmailTemplates
                .Where(template => template.Key == EmailTemplateKeys.FirstWorkout)
                .ExecuteDeleteAsync();

        Assert.Equal(HttpStatusCode.OK, await Sync(rider, StructuredRide(owner, "No template")));
        using var missingBarrierTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        Assert.Equal(EmailSendResult.TemplateNotFound,
            await TestConfirmationMail.ReceiveFirstWorkoutAttemptAsync(email, missingBarrierTimeout.Token));
        await WaitUntil(async () =>
        {
            await using var scope = factory.Services.CreateAsyncScope();
            return !await scope.ServiceProvider.GetRequiredService<AccountDbContext>().FirstWorkoutEmailClaims
                .AnyAsync(claim => claim.UserId == owner);
        });
        Assert.False(TestConfirmationMail.TryReceiveFirstWorkout(email, out _));

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            scope.ServiceProvider.GetRequiredService<AccountDbContext>().EmailTemplates.Add(new EmailTemplate
            {
                Key = EmailTemplateKeys.FirstWorkout, Locale = "en", Subject = "First workout",
                HtmlBody = "<p>{{firstName}}</p>", TextBody = "{{firstName}}",
            });
            await scope.ServiceProvider.GetRequiredService<AccountDbContext>().SaveChangesAsync();
        }
        TestConfirmationMail.SetFirstWorkoutResult(email, EmailSendResult.Failed);
        Assert.Equal(HttpStatusCode.OK, await Sync(rider, StructuredRide(owner, "Failed delivery")));
        using var deliveryBarrierTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        Assert.Equal(EmailSendResult.Failed,
            await TestConfirmationMail.ReceiveFirstWorkoutAttemptAsync(email, deliveryBarrierTimeout.Token));
        await using (var scope = factory.Services.CreateAsyncScope())
            Assert.True(await scope.ServiceProvider.GetRequiredService<AccountDbContext>().FirstWorkoutEmailClaims
                .AnyAsync(claim => claim.UserId == owner));
        using var deliveryBarrier = factory.CreateClient();
        var (deliveryBarrierEmail, deliveryBarrierOwner) = await RegisterAndCompleteProfile(deliveryBarrier);
        Assert.Equal(HttpStatusCode.OK, await Sync(deliveryBarrier,
            StructuredRide(deliveryBarrierOwner, "Queue barrier")));
        _ = await TestConfirmationMail.ReceiveFirstWorkoutAsync(deliveryBarrierEmail, deliveryBarrierTimeout.Token);
        TestConfirmationMail.SetFirstWorkoutResult(email, EmailSendResult.Accepted);
        Assert.Equal(HttpStatusCode.OK, await Sync(rider, StructuredRide(owner, "After failed delivery")));
        using var finalBarrier = factory.CreateClient();
        var (finalBarrierEmail, finalBarrierOwner) = await RegisterAndCompleteProfile(finalBarrier);
        Assert.Equal(HttpStatusCode.OK, await Sync(finalBarrier,
            StructuredRide(finalBarrierOwner, "Final queue barrier")));
        _ = await TestConfirmationMail.ReceiveFirstWorkoutAsync(finalBarrierEmail, deliveryBarrierTimeout.Token);
        Assert.False(TestConfirmationMail.TryReceiveFirstWorkout(email, out _));
    }

    private static async Task<(string Email, string Owner)> RegisterAndCompleteProfile(HttpClient rider)
    {
        var email = $"{Guid.NewGuid():N}@example.invalid";
        using var registration = await EmailTests.Post(rider, "register", new
        {
            email, password = Password, confirmPassword = Password,
        });
        registration.EnsureSuccessStatusCode();
        var owner = (await registration.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        rider.DefaultRequestHeaders.Add("X-CoreGrind-Owner", owner);
        using var profile = await EmailTests.Post(rider, "profile", new
        {
            expectedRevision = 0, complete = true,
            values = new { firstName = "Alex", lastName = "Rider", countryCode = "SE", ftpWatts = 200, ftpStatus = "estimated" },
        });
        profile.EnsureSuccessStatusCode();
        return (email, owner);
    }

    private static Task<HttpResponseMessage> SaveEmailPreference(HttpClient rider, string category, bool enabled) =>
        EmailTests.Post(rider, "email-preferences", new { category, enabled });

    private static ActivityRecording StructuredRide(string owner, string name)
    {
        var fixture = ActivityFitTests.Recording(true);
        var start = fixture.Snapshot.StartedAtUtc!.Value;
        var id = Guid.NewGuid();
        var samples = Enumerable.Range(0, 61).Select(second => new ActivitySample
        {
            SourceId = "power-meter", ObservedAtUtc = start.AddSeconds(second), ActiveSeconds = second,
            ContinuityId = "power-session", PowerWatts = 200, HeartRateBpm = null, CadenceRpm = null,
        }).ToArray();
        return fixture with
        {
            Id = id, OwnerId = owner, Name = name, Telemetry = new(1,
                [new("power-meter", "Power meter", "physical", ["powerWatts"])], [], samples),
            Snapshot = fixture.Snapshot with
            {
                Id = id, OwnerId = owner, WorkoutId = Guid.NewGuid(), WorkoutRevision = 1,
                Workout = fixture.Snapshot.Workout! with { Name = name }, FtpWatts = 200,
            },
        };
    }

    private static async Task<HttpStatusCode> Sync(HttpClient rider, ActivityRecording recording)
    {
        var csrf = await rider.GetFromJsonAsync<JsonElement>("/api/v1/account/csrf");
        rider.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        rider.DefaultRequestHeaders.Add("X-CSRF-TOKEN", csrf.GetProperty("token").GetString());
        using var content = new StringContent(ActivityRules.Write(recording), Encoding.UTF8, "application/json");
        using var response = await rider.PostAsync($"{ActivityPath}/{recording.Id:D}/sync", content);
        if (response.StatusCode == HttpStatusCode.BadRequest && recording.Import is null)
            throw new InvalidOperationException(await response.Content.ReadAsStringAsync());
        return response.StatusCode;
    }

    private static async Task WaitUntil(Func<Task<bool>> condition)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        while (!await condition())
        {
            timeout.Token.ThrowIfCancellationRequested();
            await Task.Delay(20, timeout.Token);
        }
    }
}
