using System.Net;
using System.Collections.Concurrent;
using System.Data.Common;
using System.Net.Http.Json;
using System.Text.Json;
using CoreGrind.Api.Fitness;
using CoreGrind.Core.Activities;
using CoreGrind.Core.Fitness;
using CoreGrind.Core.Workouts;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using static CoreGrind.Api.Tests.HubPlanSyncTests;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class TrainingCalendarTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string HubPlan = "10000000-0000-4000-8000-000000000001";
    private const string Calendar = "/api/v1/training-calendar";
    private const string Activation = $"/api/v1/training-plans/{HubPlan}/versions/1/activate";
    private const string Monday = "2027-01-04";
    private const string FollowingMonday = "2027-01-11";

    [Fact]
    public async Task Calendar_subscription_is_owner_scoped_feed_only_revocable_and_empty_when_no_entries_exist()
    {
        using var root = database.CreateFactory();
        using var app = Configure(root, Source(), request => Json(HttpStatusCode.OK, new { }));
        var (owner, _) = await SeedRider(app);
        var (otherOwner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        using var other = Client(app, "User", otherOwner);
        using var anonymous = app.CreateClient();

        using (var denied = await anonymous.GetAsync($"{Calendar}/subscriptions"))
            Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        using (var withoutCsrf = await rider.PostAsJsonAsync($"{Calendar}/subscriptions/enable", new { }))
            Assert.Equal(HttpStatusCode.BadRequest, withoutCsrf.StatusCode);
        var first = await Write(rider, owner, $"{Calendar}/subscriptions/enable", new { });
        var url = Text(first, "url");
        var token = url.Split('/').Last();
        Assert.StartsWith("https://coregrind.example.invalid/api/v1/training-calendar/subscriptions/feed/", url);
        Assert.Equal(43, url.Split('/').Last().Length);
        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            var stored = await db.CalendarSubscriptions.SingleAsync(item => item.UserId == owner);
            Assert.NotEqual(token, stored.TokenDigest);
            Assert.NotEqual(token, stored.ProtectedToken);
            Assert.Equal(64, stored.TokenDigest.Length);
        }
        var again = await Write(rider, owner, $"{Calendar}/subscriptions/enable", new { });
        Assert.Equal(url, Text(again, "url"));
        Assert.False((await other.GetFromJsonAsync<JsonElement>($"{Calendar}/subscriptions")).GetProperty("enabled").GetBoolean());

        using (var response = await anonymous.GetAsync(url))
        {
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Contains("text/calendar", response.Content.Headers.ContentType!.ToString());
            Assert.Contains("private", response.Headers.CacheControl!.ToString());
            Assert.Contains("no-store", response.Headers.CacheControl.ToString());
            var body = await response.Content.ReadAsStringAsync();
            Assert.Contains("BEGIN:VCALENDAR", body);
            Assert.Contains("END:VCALENDAR", body);
            Assert.DoesNotContain("VEVENT", body);
        }
        using (var tokenIsNotSession = await anonymous.GetAsync($"{Calendar}?weekStart={Monday}"))
            Assert.Equal(HttpStatusCode.Unauthorized, tokenIsNotSession.StatusCode);

        var regenerated = await Write(rider, owner, $"{Calendar}/subscriptions/regenerate", new { });
        var newUrl = Text(regenerated, "url");
        Assert.NotEqual(url, newUrl);
        using (var old = await anonymous.GetAsync(url)) Assert.Equal(HttpStatusCode.NotFound, old.StatusCode);
        using (var valid = await anonymous.GetAsync(newUrl)) Assert.Equal(HttpStatusCode.OK, valid.StatusCode);
        await Write(rider, owner, $"{Calendar}/subscriptions/disable", new { });
        using (var revoked = await anonymous.GetAsync(newUrl)) Assert.Equal(HttpStatusCode.NotFound, revoked.StatusCode);
    }

    [Fact]
    public async Task Calendar_entry_lookup_is_owner_scoped_and_returns_its_current_date()
    {
        using var root = database.CreateFactory();
        using var app = Configure(root, Source(), request => Json(HttpStatusCode.OK, new { }));
        var (owner, workout) = await SeedRider(app);
        var (otherOwner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        using var other = Client(app, "User", otherOwner);
        var id = Guid.NewGuid();
        await Write(rider, owner, Calendar + "/entries", new
        {
            entryId = id, date = Monday, workout = new { kind = "personal", id = workout, version = 1 },
        });
        var lookup = await rider.GetFromJsonAsync<JsonElement>($"{Calendar}/entries/{id}");
        Assert.Equal(Monday, Text(lookup, "date"));
        using var foreign = await other.GetAsync($"{Calendar}/entries/{id}");
        Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
    }

    [Fact]
    public async Task Calendar_feed_keeps_occurrence_ids_on_reschedule_and_removes_cancelled_workouts()
    {
        using var root = database.CreateFactory();
        using var app = Configure(root, Source(), request => Json(HttpStatusCode.OK, new { }));
        var (owner, workout) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        using var anonymous = app.CreateClient();
        var firstId = Guid.NewGuid();
        var secondId = Guid.NewGuid();
        foreach (var id in new[] { firstId, secondId })
            await Write(rider, owner, Calendar + "/entries", new
            {
                entryId = id, date = Monday, workout = new { kind = "personal", id = workout, version = 1 },
            });
        var subscription = await Write(rider, owner, $"{Calendar}/subscriptions/enable", new { });
        var feedUrl = Text(subscription, "url");
        var initial = await anonymous.GetStringAsync(feedUrl);
        Assert.Contains($"UID:{firstId}@coregrind", initial);
        Assert.Contains($"UID:{secondId}@coregrind", initial);
        Assert.Equal(2, initial.Split("BEGIN:VEVENT", StringSplitOptions.None).Length - 1);
        Assert.Contains("DTSTART;VALUE=DATE:20270104", initial);
        Assert.Contains("TRANSP:TRANSPARENT", initial);

        await Edit(rider, owner, firstId, "move", new { revision = 1, date = FollowingMonday });
        var moved = await anonymous.GetStringAsync(feedUrl);
        var movedEvents = moved.Split("BEGIN:VEVENT", StringSplitOptions.None).Skip(1).ToArray();
        var movedEvent = Assert.Single(movedEvents,
            item => item.Contains($"UID:{firstId}@coregrind", StringComparison.Ordinal));
        Assert.Contains("DTSTART;VALUE=DATE:20270111", movedEvent);
        Assert.Contains("DTSTART;VALUE=DATE:20270104", moved);

        await Edit(rider, owner, secondId, "remove", new { revision = 1 });
        var removed = await anonymous.GetStringAsync(feedUrl);
        Assert.Contains($"UID:{firstId}@coregrind", removed);
        Assert.DoesNotContain($"UID:{secondId}@coregrind", removed);
    }

    [Fact]
    public async Task Calendar_feed_follows_plan_activation_breaks_replacements_and_a_new_plan_on_the_same_url()
    {
        using var root = database.CreateFactory();
        using var app = WithPublishedPlan(root);
        var (owner, workoutId) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        using var anonymous = app.CreateClient();
        var url = Text(await Write(rider, owner, $"{Calendar}/subscriptions/enable", new { }), "url");
        await RunSync(rider);
        var planId = Guid.NewGuid();
        await Write(rider, owner, Activation, new { activationId = planId, startDate = Monday });
        var entries = (await Week(rider, Monday)).GetProperty("entries");
        var firstId = entries[0].GetProperty("id").GetGuid();
        var secondId = entries[1].GetProperty("id").GetGuid();
        var sundayId = entries[2].GetProperty("id").GetGuid();

        var activated = await Events(anonymous, url);
        Assert.Equal(4, activated.Count);
        var first = activated[firstId];
        Assert.Matches(@"SUMMARY:Fixture Endurance 30 \(30 min\) · TSS \d+ · IF \d\.\d\d\r\n", first);
        Assert.Contains("DTSTART;VALUE=DATE:20270105", first);
        Assert.Contains("Planned duration: 30 min", first);
        Assert.Contains("Training focus: Endurance", first);
        Assert.Contains("Training plan: Two-week calendar fixture (week 1)", first);
        Assert.Contains($"URL:https://coregrind.example.invalid/calendar?entry={firstId}", first);
        Assert.Contains($"Workout in CoreGrind: https://coregrind.example.invalid/calendar?entry={firstId}", first);

        var breakPath = $"{Calendar}/plans/{planId}/break";
        const string from = "2027-01-08", through = "2027-01-10";
        var preview = await Write(rider, owner, breakPath + "/preview", new { from, through, action = "shift" });
        await Write(rider, owner, breakPath + "/confirm",
            new { from, through, action = "shift", previewToken = Text(preview, "previewToken") });
        var shifted = await Events(anonymous, url);
        Assert.Equal(activated.Keys.Order(), shifted.Keys.Order());
        // The session moves into the following calendar week but stays in its authored plan week.
        Assert.Contains("DTSTART;VALUE=DATE:20270113", shifted[sundayId]);
        Assert.Contains("(week 1)", shifted[sundayId]);
        Assert.True(Sequence(shifted[sundayId]) > Sequence(activated[sundayId]));

        preview = await Write(rider, owner, breakPath + "/preview",
            new { from = "2027-01-05", through = "2027-01-05", action = "skip" });
        await Write(rider, owner, breakPath + "/confirm", new
        {
            from = "2027-01-05", through = "2027-01-05", action = "skip", previewToken = Text(preview, "previewToken"),
        });
        var skipped = await Events(anonymous, url);
        Assert.Equal(2, skipped.Count);
        Assert.DoesNotContain(firstId, skipped.Keys);
        Assert.DoesNotContain(secondId, skipped.Keys);

        var revision = Entry(await Week(rider, FollowingMonday), sundayId).GetProperty("revision").GetInt32();
        await Edit(rider, owner, sundayId, "replace",
            new { revision, workout = new { kind = "personal", id = workoutId, version = 1 } });
        var replaced = (await Events(anonymous, url))[sundayId];
        Assert.Contains("SUMMARY:Standalone workout (30 min)", replaced);
        Assert.True(Sequence(replaced) > Sequence(shifted[sundayId]));

        await Edit(rider, owner, sundayId, "replace", new { revision = revision + 1, workout = new { kind = "outdoor" } });
        var outdoor = (await Events(anonymous, url))[sundayId];
        Assert.Matches(@"SUMMARY:Outdoor[^·(]*\r\n", outdoor);
        Assert.DoesNotContain("Planned duration", outdoor);
        Assert.DoesNotContain("TSS", outdoor);
        Assert.True(Sequence(outdoor) > Sequence(replaced));

        await Write(rider, owner, $"{Calendar}/plans/{planId}/abandon", new { });
        Assert.Empty(await Events(anonymous, url));
        await Write(rider, owner, Activation, new { activationId = Guid.NewGuid(), startDate = FollowingMonday });
        var restarted = await Events(anonymous, url);
        Assert.Equal(4, restarted.Count);
        Assert.Empty(restarted.Keys.Intersect(activated.Keys));
        Assert.All(restarted.Values, item => Assert.Contains("Training plan: Two-week calendar fixture", item));
    }

    [Fact]
    public async Task Calendar_feeds_hold_only_their_owners_workouts_and_stop_working_when_the_account_is_deleted()
    {
        using var root = database.CreateFactory();
        using var app = WithPublishedPlan(root);
        var (owner, workout) = await SeedRider(app);
        var (otherOwner, otherWorkout) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        using var other = Client(app, "User", otherOwner);
        using var anonymous = app.CreateClient();
        var id = Guid.NewGuid();
        var otherId = Guid.NewGuid();
        await Write(rider, owner, Calendar + "/entries", new
        {
            entryId = id, date = Monday, workout = new { kind = "personal", id = workout, version = 1 },
        });
        await Write(other, otherOwner, Calendar + "/entries", new
        {
            entryId = otherId, date = Monday, workout = new { kind = "personal", id = otherWorkout, version = 1 },
        });
        var url = Text(await Write(rider, owner, $"{Calendar}/subscriptions/enable", new { }), "url");
        var otherUrl = Text(await Write(other, otherOwner, $"{Calendar}/subscriptions/enable", new { }), "url");

        Assert.Equal(id, Assert.Single(await Events(anonymous, url)).Key);
        Assert.Equal(otherId, Assert.Single(await Events(anonymous, otherUrl)).Key);

        // A token the server can no longer decrypt can still be replaced or disabled.
        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            await db.CalendarSubscriptions.Where(item => item.UserId == owner)
                .ExecuteUpdateAsync(setters => setters.SetProperty(item => item.ProtectedToken, "unreadable"));
        }
        var unreadable = await Write(rider, owner, $"{Calendar}/subscriptions/enable", new { });
        Assert.True(unreadable.GetProperty("enabled").GetBoolean());
        Assert.Equal(JsonValueKind.Null, unreadable.GetProperty("url").ValueKind);

        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            await db.Users.Where(user => user.Id == owner).ExecuteDeleteAsync();
        }
        using (var deleted = await anonymous.GetAsync(url)) Assert.Equal(HttpStatusCode.NotFound, deleted.StatusCode);
        Assert.Equal(otherId, Assert.Single(await Events(anonymous, otherUrl)).Key);
    }

    [Fact]
    public async Task Activation_requires_a_ready_revision_and_monday_and_preserves_authored_dates_and_workouts()
    {
        var exportAvailable = false;
        var secondRevision = false;
        var source = Source();
        using var root = database.CreateFactory();
        using var app = Configure(root, source, request =>
        {
            if (request.AbsolutePath.EndsWith("/changes", StringComparison.Ordinal))
                return Cursor(request) switch
                {
                    0 => Page(1, [Event(1, "plan", "published", HubPlan, 1)]),
                    1 when secondRevision => Page(3, [Event(2, "plan", "superseded", HubPlan, 1),
                        Event(3, "plan", "published", HubPlan, 2)]),
                    var cursor => Page(cursor, []),
                };
            if (!exportAvailable) return Json(HttpStatusCode.ServiceUnavailable, new { });
            return Json(HttpStatusCode.OK, Fixture(request.AbsolutePath.EndsWith("/2/export", StringComparison.Ordinal) ? 2 : 1));
        });
        var (owner, _) = await SeedRider(app);
        var (otherOwner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        using var other = Client(app, "User", otherOwner);
        var activationId = Guid.NewGuid();
        await RunSync(rider);
        using (var pending = await Post(rider, owner, Activation, new { activationId, startDate = Monday }))
            Assert.Equal(HttpStatusCode.Conflict, pending.StatusCode);
        Assert.Empty((await Week(rider, Monday)).GetProperty("entries").EnumerateArray());
        exportAvailable = true;
        await RunSync(rider);

        using (var tuesday = await Post(rider, owner, Activation, new { activationId, startDate = "2027-01-05" }))
            Assert.Equal(HttpStatusCode.BadRequest, tuesday.StatusCode);
        using (var withoutCsrf = await rider.PostAsJsonAsync(Activation, new { activationId, startDate = Monday }))
            Assert.Equal(HttpStatusCode.BadRequest, withoutCsrf.StatusCode);
        var activated = await Write(rider, owner, Activation, new { activationId, startDate = Monday });
        Assert.Equal(activationId, activated.GetProperty("id").GetGuid());
        Assert.Equal(Monday, activated.GetProperty("startDate").GetString());
        Assert.Equal(1, activated.GetProperty("hubPlanVersion").GetInt32());
        Assert.Equal("endurance", activated.GetProperty("weekFocuses")[0].GetString());
        await Write(rider, owner, Activation, new { activationId, startDate = Monday }); // Safe retry.

        var week = await Week(rider, Monday);
        var original = week.GetProperty("entries").EnumerateArray().ToArray();
        Assert.Single(week.GetProperty("plans").EnumerateArray());
        Assert.Equal(new[] { "2027-01-05", "2027-01-05", "2027-01-10" }, original.Select(item => Text(item, "date")));
        Assert.Equal("Fixture Endurance 30", original[0].GetProperty("workout").GetProperty("name").GetString());
        Assert.Equal("Fixture Recovery 20", original[1].GetProperty("workout").GetProperty("name").GetString());
        Assert.Equal(2, week.GetProperty("profiles").GetArrayLength());
        var next = Assert.Single((await Week(rider, FollowingMonday)).GetProperty("entries").EnumerateArray());
        Assert.Equal(FollowingMonday, Text(next, "date"));
        Assert.Empty((await Week(other, Monday)).GetProperty("entries").EnumerateArray());

        var firstId = original[0].GetProperty("id").GetGuid();
        var sundayId = original[2].GetProperty("id").GetGuid();
        var nextId = next.GetProperty("id").GetGuid();
        using (var foreign = await Post(other, otherOwner, $"{Calendar}/entries/{firstId}/move",
            new { revision = 1, date = Monday }))
            Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        await Edit(rider, owner, sundayId, "move", new { revision = 1, date = Monday });
        await Edit(rider, owner, firstId, "swap", new { revision = 1, otherId = nextId, otherRevision = 1 });
        using (var stale = await Post(rider, owner, $"{Calendar}/entries/{sundayId}/remove", new { revision = 1 }))
            Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        await Edit(rider, owner, sundayId, "replace", new { revision = 2, workout = new { kind = "outdoor" } });

        secondRevision = true;
        await RunSync(rider);
        week = await Week(rider, Monday);
        var moved = Entry(week, sundayId);
        Assert.Equal("2027-01-10", Text(moved, "originalDate"));
        Assert.Equal(Monday, Text(moved, "date"));
        Assert.Equal("outdoor", Text(moved.GetProperty("workout"), "kind"));
        Assert.Equal(1, moved.GetProperty("originalWorkout").GetProperty("version").GetInt32());
        Assert.Equal(Text(original[2], "planSessionId"), Text(moved, "planSessionId"));
        Assert.Equal(1, week.GetProperty("plans")[0].GetProperty("hubPlanVersion").GetInt32());
        Assert.Equal(FollowingMonday, Text(Entry(week, nextId), "originalDate"));
        Assert.Equal("2027-01-05", Text(Entry(week, nextId), "date"));
        Assert.Equal("2027-01-05", Text(Entry(await Week(rider, FollowingMonday), firstId), "originalDate"));
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        Assert.Equal(4, await db.TrainingCalendarEntries.CountAsync(entry => entry.UserId == owner && entry.PlanId == activationId));
        Assert.Equal(2, await db.HubPlanRevisions.CountAsync(revision => revision.Source == source &&
            revision.Id == Guid.Parse(HubPlan)));
    }

    [Fact]
    public async Task Next_planned_ride_follows_the_current_calendar_and_returns_the_pinned_workout()
    {
        using var root = database.CreateFactory();
        using var app = Configure(root, Source(), request => request.AbsolutePath.EndsWith("/changes", StringComparison.Ordinal)
            ? Cursor(request) == 0 ? Page(1, [Event(1, "plan", "published", HubPlan, 1)]) : Page(1, [])
            : Json(HttpStatusCode.OK, Fixture(1)));
        var (owner, workoutId) = await SeedRider(app);
        var (otherOwner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        using var other = Client(app, "User", otherOwner);
        await RunSync(rider);
        await Activate(rider, owner);
        var entries = (await Week(rider, Monday)).GetProperty("entries");
        var firstId = entries[0].GetProperty("id").GetGuid();
        var secondId = entries[1].GetProperty("id").GetGuid();
        var sundayId = entries[2].GetProperty("id").GetGuid();

        async Task<JsonElement> Next(HttpClient client, string from) =>
            (await client.GetFromJsonAsync<JsonElement>($"{Calendar}/next-planned-ride?from={from}")).GetProperty("ride");

        await Write(rider, owner, Calendar + "/entries", new
        {
            entryId = Guid.NewGuid(), date = Monday,
            workout = new { kind = "personal", id = workoutId, version = 1 },
        });
        var first = await Next(rider, Monday);
        Assert.Equal(firstId, first.GetProperty("id").GetGuid());
        Assert.Equal("2027-01-05", Text(first, "date"));
        Assert.Equal("Fixture Endurance 30", Text(first.GetProperty("definition"), "name"));
        Assert.Equal(JsonValueKind.Null, (await Next(other, Monday)).ValueKind);

        await Edit(rider, owner, firstId, "remove", new { revision = 1 });
        await Edit(rider, owner, secondId, "replace",
            new { revision = 1, workout = new { kind = "personal", id = workoutId, version = 1 } });
        var replacement = await Next(rider, "2027-01-05");
        Assert.Equal(secondId, replacement.GetProperty("id").GetGuid());
        Assert.Equal(workoutId, replacement.GetProperty("workout").GetProperty("id").GetGuid());
        Assert.Equal("Standalone workout", Text(replacement.GetProperty("workout"), "name"));
        Assert.Equal(FixtureWorkout(1, 0).Name, Text(replacement.GetProperty("definition"), "name"));

        await Edit(rider, owner, sundayId, "replace", new { revision = 1, workout = new { kind = "outdoor" } });
        var outdoor = await Next(rider, "2027-01-06");
        Assert.Equal(sundayId, outdoor.GetProperty("id").GetGuid());
        Assert.Equal(JsonValueKind.Null, outdoor.GetProperty("definition").ValueKind);
        Assert.Equal(FollowingMonday, Text(await Next(rider, FollowingMonday), "date"));
        Assert.Equal(JsonValueKind.Null, (await Next(rider, "2027-01-12")).ValueKind);
    }

    [Fact]
    public async Task Break_preview_detects_overlaps_and_stale_edits_without_moving_standalone_workouts()
    {
        using var root = database.CreateFactory();
        using var app = Configure(root, Source(), request => request.AbsolutePath.EndsWith("/changes", StringComparison.Ordinal)
            ? Cursor(request) == 0 ? Page(1, [Event(1, "plan", "published", HubPlan, 1)]) : Page(1, [])
            : Json(HttpStatusCode.OK, Fixture(1)));
        var (owner, workoutId) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        await RunSync(rider);
        var planId = Guid.NewGuid();
        await Write(rider, owner, Activation, new { activationId = planId, startDate = Monday });
        var choices = await rider.GetFromJsonAsync<JsonElement>($"{Calendar}/workouts?q=Standalone");
        Assert.Equal(workoutId, Assert.Single(choices.EnumerateArray()).GetProperty("id").GetGuid());
        var hubChoices = await rider.GetFromJsonAsync<JsonElement>($"{Calendar}/workouts?q=Fixture%20Endurance");
        Assert.Equal("hub", Text(Assert.Single(hubChoices.EnumerateArray()), "kind"));

        var breakPath = $"{Calendar}/plans/{planId}/break";
        const string from = "2027-01-08", through = "2027-01-10", action = "shift";
        var preview = await Write(rider, owner, breakPath + "/preview", new { from, through, action });
        Assert.Equal(3, preview.GetProperty("days").GetInt32());
        Assert.Equal(new[] { "2027-01-13", "2027-01-14" },
            preview.GetProperty("changes").EnumerateArray().Select(change => Text(change, "to")));
        Assert.Empty(preview.GetProperty("overlaps").EnumerateArray());
        var standaloneId = Guid.NewGuid();
        await Write(rider, owner, Calendar + "/entries", new
        {
            entryId = standaloneId, date = "2027-01-13",
            workout = new { kind = "personal", id = workoutId, version = 1 },
        });
        using (var stale = await Post(rider, owner, breakPath + "/confirm",
            new { from, through, action, previewToken = Text(preview, "previewToken") }))
            Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);

        preview = await Write(rider, owner, breakPath + "/preview", new { from, through, action });
        var overlap = Assert.Single(preview.GetProperty("overlaps").EnumerateArray());
        Assert.Equal("2027-01-13", Text(overlap, "date"));
        Assert.Equal(2, overlap.GetProperty("entries").GetArrayLength());
        Assert.Contains(overlap.GetProperty("entries").EnumerateArray(), entry =>
            entry.GetProperty("id").GetGuid() == standaloneId && !entry.GetProperty("moving").GetBoolean());
        await Write(rider, owner, breakPath + "/confirm",
            new { from, through, action, previewToken = Text(preview, "previewToken") });

        var next = await Week(rider, FollowingMonday);
        Assert.Equal(new[] { "2027-01-13", "2027-01-13", "2027-01-14" },
            next.GetProperty("entries").EnumerateArray().Select(item => Text(item, "date")));
        var standalone = Entry(next, standaloneId);
        Assert.Equal(JsonValueKind.Null, standalone.GetProperty("planId").ValueKind);
        Assert.Equal("2027-01-13", Text(standalone, "originalDate"));

        var skipPreview = await Write(rider, owner, breakPath + "/preview",
            new { from = "2027-01-05", through = "2027-01-05", action = "skip" });
        Assert.Equal(2, skipPreview.GetProperty("changes").GetArrayLength());
        await Write(rider, owner, breakPath + "/confirm",
            new { from = "2027-01-05", through = "2027-01-05", action = "skip", previewToken = Text(skipPreview, "previewToken") });
        Assert.All((await Week(rider, Monday)).GetProperty("entries").EnumerateArray(),
            entry => Assert.Equal("skipped", Text(entry, "status")));
        await Edit(rider, owner, standaloneId, "remove", new { revision = 1 });
        Assert.DoesNotContain((await Week(rider, FollowingMonday)).GetProperty("entries").EnumerateArray(),
            entry => entry.GetProperty("id").GetGuid() == standaloneId);
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        Assert.Equal("cancelled", await db.TrainingCalendarEntries.Where(entry => entry.Id == standaloneId)
            .Select(entry => entry.Status).SingleAsync());
    }

    [Fact]
    public async Task Calendar_launch_links_the_explicit_entry_even_if_moved_while_riding()
    {
        using var root = database.CreateFactory();
        using var app = WithPublishedPlan(root);
        var (owner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        await Activate(rider, owner);
        var week = await Week(rider, Monday);
        var entry = week.GetProperty("entries")[0];
        var id = entry.GetProperty("id").GetGuid();
        var profile = week.GetProperty("profiles")[entry.GetProperty("profileKey").GetInt32()];
        var workout = WorkoutJson.Read(profile.GetRawText())!;
        await Edit(rider, owner, id, "move", new { revision = 1, date = FollowingMonday });

        var record = Ride(owner, workout, new DateTimeOffset(2027, 1, 5, 10, 0, 0, TimeSpan.Zero),
            Guid.Parse(EnduranceId), 1, Guid.Parse(EnduranceId), id);
        await Upload(rider, record);
        await Upload(rider, record);
        var link = await LinkStatus(rider, record.Id);
        Assert.Equal("linked", Text(link, "state"));
        Assert.Equal("2027-01-05", Text(link, "localStartDate"));
        Assert.Equal(FollowingMonday, Text(link.GetProperty("entry"), "date"));
        var completed = Entry(await Week(rider, FollowingMonday), id);
        Assert.Equal("completed", Text(completed, "status"));
        Assert.Equal(record.Id, completed.GetProperty("activityId").GetGuid());
        Assert.Equal(3, completed.GetProperty("revision").GetInt32());
        Assert.Equal("2027-01-05", Text(completed, "originalDate"));

        var late = Ride(owner, workout, new DateTimeOffset(2027, 1, 7, 10, 0, 0, TimeSpan.Zero),
            Guid.Parse(EnduranceId), 1, Guid.Parse(EnduranceId), id);
        await Upload(rider, late);
        Assert.Equal("unplanned", Text(await LinkStatus(rider, late.Id), "state"));
        Assert.Equal(record.Id, Entry(await Week(rider, FollowingMonday), id).GetProperty("activityId").GetGuid());
    }

    [Fact]
    public async Task Week_summaries_split_calendar_workouts_and_keep_original_plan_load_while_actuals_follow_start_date()
    {
        using var root = database.CreateFactory();
        using var app = WithPublishedPlan(root);
        var (owner, personalWorkoutId) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        await Activate(rider, owner);

        var week = await Week(rider, Monday);
        var planEntry = week.GetProperty("entries")[0];
        var planEntryId = planEntry.GetProperty("id").GetGuid();
        var definition = WorkoutJson.Read(week.GetProperty("profiles")[planEntry.GetProperty("profileKey").GetInt32()].GetRawText())!;
        await Edit(rider, owner, planEntryId, "move", new { revision = 1, date = FollowingMonday });
        var ownEntryId = Guid.NewGuid();
        await Write(rider, owner, Calendar + "/entries", new
        {
            entryId = ownEntryId, date = "2027-01-05",
            workout = new { kind = "personal", id = personalWorkoutId, version = 1 },
        });

        var started = new DateTimeOffset(2027, 1, 5, 10, 0, 0, TimeSpan.Zero);
        var record = SteadyPower(Ride(owner, definition, started, Guid.Parse(EnduranceId), 1,
            Guid.Parse(EnduranceId), planEntryId), 200, 250);
        await Upload(rider, record);

        week = await Week(rider, Monday);
        var calendarTotals = week.GetProperty("summary");
        Assert.Equal(3, calendarTotals.GetProperty("all").GetProperty("scheduledSessionCount").GetInt32());
        Assert.Equal(1, calendarTotals.GetProperty("all").GetProperty("completedSessionCount").GetInt32());
        Assert.Equal(1800, calendarTotals.GetProperty("all").GetProperty("completedDurationSeconds").GetDouble());
        Assert.Equal(32, calendarTotals.GetProperty("all").GetProperty("completedTss").GetDouble(), 4);
        Assert.Equal(1, calendarTotals.GetProperty("plan").GetProperty("completedTssCoveredActivities").GetInt32());
        Assert.Equal(1, calendarTotals.GetProperty("own").GetProperty("scheduledSessionCount").GetInt32());

        var originalWeek = Assert.Single(week.GetProperty("originalPlanWeeks").EnumerateArray());
        var originalTotals = originalWeek.GetProperty("totals");
        Assert.Equal(3, originalTotals.GetProperty("scheduledSessionCount").GetInt32());
        Assert.Equal(1, originalTotals.GetProperty("completedSessionCount").GetInt32());
        Assert.Equal(32, originalTotals.GetProperty("completedTss").GetDouble(), 4);
        Assert.True(originalTotals.GetProperty("remainingDurationSeconds").GetDouble() <
            originalTotals.GetProperty("scheduledDurationSeconds").GetDouble());

        var nextWeek = await Week(rider, FollowingMonday);
        Assert.Equal(0, nextWeek.GetProperty("summary").GetProperty("all").GetProperty("completedSessionCount").GetInt32());
        Assert.Equal(0, nextWeek.GetProperty("originalPlanWeeks")[0].GetProperty("totals")
            .GetProperty("completedSessionCount").GetInt32());
    }

    [Fact]
    public async Task Week_uses_stored_tss_for_linked_and_unplanned_rides_and_in_all_summary_scopes()
    {
        using var root = database.CreateFactory();
        using var app = WithPublishedPlan(root);
        var (owner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        await Activate(rider, owner);

        var week = await Week(rider, Monday);
        var entry = week.GetProperty("entries")[0];
        var entryId = entry.GetProperty("id").GetGuid();
        var workout = WorkoutJson.Read(week.GetProperty("profiles")[entry.GetProperty("profileKey").GetInt32()].GetRawText())!;
        var linked = SteadyPower(Ride(owner, workout, new DateTimeOffset(2027, 1, 5, 10, 0, 0, TimeSpan.Zero),
            Guid.Parse(EnduranceId), 1, Guid.Parse(EnduranceId), entryId), 200, 250);
        var unplanned = SteadyPower(Ride(owner, FixtureWorkout(1, 0),
            new DateTimeOffset(2027, 1, 6, 10, 0, 0, TimeSpan.Zero), Guid.NewGuid(), 1), 200, 250);
        await Upload(rider, linked);
        await Upload(rider, unplanned);

        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            await db.Activities.Where(activity => activity.UserId == owner)
                .ExecuteUpdateAsync(setters => setters.SetProperty(activity => activity.TrainingStressScore,
                    activity => activity.Id == linked.Id ? 123.0 : 234.0));
        }

        week = await Week(rider, Monday);
        Assert.Equal(234, Assert.Single(week.GetProperty("rides").EnumerateArray()).GetProperty("tss").GetDouble());
        Assert.Equal(357, week.GetProperty("summary").GetProperty("all").GetProperty("completedTss").GetDouble());
        Assert.Equal(123, week.GetProperty("summary").GetProperty("plan").GetProperty("completedTss").GetDouble());
        Assert.Equal(234, week.GetProperty("summary").GetProperty("own").GetProperty("completedTss").GetDouble());
    }

    [Fact]
    public async Task Week_recalculates_stale_metrics_and_keeps_unreadable_rides_in_the_week_without_tss()
    {
        using var root = database.CreateFactory();
        using var app = WithPublishedPlan(root);
        var (owner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        await Activate(rider, owner);

        var week = await Week(rider, Monday);
        var entry = week.GetProperty("entries")[0];
        var entryId = entry.GetProperty("id").GetGuid();
        var workout = WorkoutJson.Read(week.GetProperty("profiles")[entry.GetProperty("profileKey").GetInt32()].GetRawText())!;
        var linked = SteadyPower(Ride(owner, workout, new DateTimeOffset(2027, 1, 5, 10, 0, 0, TimeSpan.Zero),
            Guid.Parse(EnduranceId), 1, Guid.Parse(EnduranceId), entryId), 200, 250);
        var badRecording = Ride(owner, FixtureWorkout(1, 0), new DateTimeOffset(2027, 1, 6, 10, 0, 0, TimeSpan.Zero),
            Guid.NewGuid(), 1);
        var healthy = SteadyPower(Ride(owner, FixtureWorkout(1, 0),
            new DateTimeOffset(2027, 1, 7, 10, 0, 0, TimeSpan.Zero), Guid.NewGuid(), 1), 200, 250);
        await Upload(rider, linked);
        await Upload(rider, badRecording);
        await Upload(rider, healthy);

        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            await db.Activities.Where(activity => activity.Id == linked.Id)
                .ExecuteUpdateAsync(setters => setters.SetProperty(activity => activity.MetricsVersion, 0)
                    .SetProperty(activity => activity.TrainingStressScore, (double?)null));
            await db.Activities.Where(activity => activity.Id == badRecording.Id)
                .ExecuteUpdateAsync(setters => setters.SetProperty(activity => activity.RecordingJson, "{}")
                    .SetProperty(activity => activity.MetricsVersion, 0));
        }

        week = await Week(rider, Monday);
        Assert.Equal(32, week.GetProperty("summary").GetProperty("plan").GetProperty("completedTss").GetDouble(), 4);
        var rides = week.GetProperty("rides").EnumerateArray().ToArray();
        Assert.Equal(2, rides.Length);
        Assert.Equal(JsonValueKind.Null,
            rides.Single(ride => ride.GetProperty("id").GetGuid() == badRecording.Id).GetProperty("tss").ValueKind);
        Assert.True(rides.Single(ride => ride.GetProperty("id").GetGuid() == healthy.Id).GetProperty("tss").GetDouble() > 0);
        var all = week.GetProperty("summary").GetProperty("all");
        Assert.Equal(3, all.GetProperty("completedSessionCount").GetInt32());
        Assert.Equal(5400, all.GetProperty("completedDurationSeconds").GetDouble());
        Assert.Equal(2, all.GetProperty("completedTssCoveredActivities").GetInt32());
        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            Assert.Equal(ActivityFitnessMetrics.CurrentVersion,
                await db.Activities.Where(activity => activity.Id == linked.Id).Select(activity => activity.MetricsVersion).SingleAsync());
            Assert.Equal(ActivityFitnessMetrics.CurrentVersion,
                await db.Activities.Where(activity => activity.Id == badRecording.Id).Select(activity => activity.MetricsVersion).SingleAsync());
        }
    }

    [Fact]
    public async Task Week_activity_query_reads_stored_tss_without_selecting_recording_json()
    {
        var commands = new SqlCapture();
        using var root = database.CreateFactory();
        using var app = Configure(root, Source(), request => Json(HttpStatusCode.OK, new { })).WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            services.AddDbContext<AccountDbContext>(options => options.AddInterceptors(commands))));
        var (owner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);

        await Week(rider, Monday);

        Assert.Contains(commands.Text, command => command.Contains("training_stress_score", StringComparison.OrdinalIgnoreCase) &&
            command.Contains("activities", StringComparison.OrdinalIgnoreCase) &&
            !command.Contains("recording", StringComparison.OrdinalIgnoreCase));
    }

    private sealed class SqlCapture : DbCommandInterceptor
    {
        private readonly ConcurrentBag<string> commands = [];
        public IReadOnlyCollection<string> Text => commands;

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            commands.Add(command.CommandText);
            return ValueTask.FromResult(result);
        }
    }

    [Fact]
    public async Task Rides_without_a_calendar_workout_appear_on_their_local_start_date_and_count_in_all_and_own_totals()
    {
        using var root = database.CreateFactory();
        using var app = WithPublishedPlan(root);
        var (owner, personalWorkoutId) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        var workout = FixtureWorkout(1, 0);
        // 23:30 UTC on Wednesday is Thursday in Stockholm.
        var record = Ride(owner, workout, new DateTimeOffset(2027, 1, 6, 23, 30, 0, TimeSpan.Zero),
            personalWorkoutId, 1, timeZone: "Europe/Stockholm");
        await Upload(rider, record);
        Assert.Equal("unplanned", Text(await LinkStatus(rider, record.Id), "state"));

        var week = await Week(rider, Monday);
        Assert.Empty(week.GetProperty("entries").EnumerateArray());
        var ride = Assert.Single(week.GetProperty("rides").EnumerateArray());
        Assert.Equal(record.Id, ride.GetProperty("id").GetGuid());
        Assert.Equal("2027-01-07", Text(ride, "date"));
        Assert.Equal(record.Name, Text(ride, "name"));
        Assert.Equal(ActivityOrigins.Recorded, Text(ride, "origin"));
        Assert.Equal(record.Snapshot.ActiveSeconds, ride.GetProperty("durationSeconds").GetDouble());
        var summary = week.GetProperty("summary");
        Assert.Equal(1, summary.GetProperty("all").GetProperty("completedSessionCount").GetInt32());
        Assert.Equal(1, summary.GetProperty("own").GetProperty("completedSessionCount").GetInt32());
        Assert.Equal(0, summary.GetProperty("plan").GetProperty("completedSessionCount").GetInt32());
        Assert.Equal(0, summary.GetProperty("all").GetProperty("scheduledSessionCount").GetInt32());

        // Rides saved before the local start date was recorded get it after startup.
        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            await db.Activities.Where(activity => activity.UserId == owner)
                .ExecuteUpdateAsync(setters => setters.SetProperty(activity => activity.LocalStartDate, (DateOnly?)null));
            await CoreGrind.Api.Plans.ActivityCalendarLink.BackfillStartDates(db, CancellationToken.None);
            Assert.False(await db.Activities.AnyAsync(activity => activity.UserId == owner && activity.LocalStartDate == null));
        }
        Assert.Equal("2027-01-07", Text(Assert.Single((await Week(rider, Monday)).GetProperty("rides").EnumerateArray()), "date"));

        // A ride linked to a calendar workout is shown by its entry, not again as a ride.
        await Activate(rider, owner);
        var planWeek = await Week(rider, Monday);
        var entry = planWeek.GetProperty("entries")[0];
        var entryId = entry.GetProperty("id").GetGuid();
        var definition = WorkoutJson.Read(planWeek.GetProperty("profiles")[entry.GetProperty("profileKey").GetInt32()].GetRawText())!;
        var planned = Ride(owner, definition, new DateTimeOffset(2027, 1, 5, 10, 0, 0, TimeSpan.Zero),
            Guid.Parse(EnduranceId), 1, Guid.Parse(EnduranceId), entryId);
        await Upload(rider, planned);
        planWeek = await Week(rider, Monday);
        Assert.Equal(planned.Id, Entry(planWeek, entryId).GetProperty("activityId").GetGuid());
        Assert.Equal(record.Id, Assert.Single(planWeek.GetProperty("rides").EnumerateArray()).GetProperty("id").GetGuid());
        Assert.Equal(2, planWeek.GetProperty("summary").GetProperty("all").GetProperty("completedSessionCount").GetInt32());
        Assert.Empty((await Week(rider, FollowingMonday)).GetProperty("rides").EnumerateArray());
    }

    [Fact]
    public async Task Hub_identity_matches_across_revisions_using_start_time_in_the_riders_zone()
    {
        using var root = database.CreateFactory();
        using var app = WithPublishedPlan(root);
        var (owner, _) = await SeedRider(app);
        var (otherOwner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        using var other = Client(app, "User", otherOwner);
        await Activate(rider, owner);

        // Sunday 23:50 in the rider's zone, Monday UTC. The session ends on local Monday.
        var workout = FixtureWorkout(2, 0);
        var record = Ride(owner, workout, new DateTimeOffset(2027, 1, 11, 4, 50, 0, TimeSpan.Zero),
            Guid.NewGuid(), 2, Guid.Parse(EnduranceId), timeZone: "America/New_York");
        await Upload(rider, record);
        var link = await LinkStatus(rider, record.Id);
        Assert.Equal("linked", Text(link, "state"));
        Assert.Equal("2027-01-10", Text(link, "localStartDate"));
        Assert.Equal("2027-01-10", Text(link.GetProperty("entry"), "date"));
        var sunday = (await Week(rider, Monday)).GetProperty("entries")[2];
        Assert.Equal(1, sunday.GetProperty("workout").GetProperty("version").GetInt32());
        Assert.Equal(record.Id, sunday.GetProperty("activityId").GetGuid());
        Assert.Equal("scheduled", Text((await Week(rider, FollowingMonday)).GetProperty("entries")[0], "status"));
        using var foreign = await other.GetAsync($"/api/v1/activities/{record.Id}/calendar-link");
        Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
    }

    [Fact]
    public async Task Structure_ignores_metadata_and_uses_the_selected_replacement()
    {
        using var root = database.CreateFactory();
        using var app = WithPublishedPlan(root);
        var (owner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        await Activate(rider, owner);
        var sunday = (await Week(rider, Monday)).GetProperty("entries")[2];
        var id = sunday.GetProperty("id").GetGuid();
        await Edit(rider, owner, id, "replace", new { revision = 1,
            workout = new { kind = "hub", id = "20000000-0000-4000-8000-000000000002", version = 1 } });
        var recovery = FixtureWorkout(1, 1);
        var copy = recovery with
        {
            Name = "An independent import", Tags = ["test"],
            Sequence = recovery.Sequence!.Select(step => step with { Id = Guid.NewGuid().ToString() }).ToArray(),
        };
        var record = Ride(owner, copy, new DateTimeOffset(2027, 1, 10, 12, 0, 0, TimeSpan.Zero), Guid.NewGuid(), 1);
        await Upload(rider, record);
        var link = await LinkStatus(rider, record.Id);
        Assert.Equal("linked", Text(link, "state"));
        Assert.Equal(id, link.GetProperty("entry").GetProperty("id").GetGuid());
        var completed = Entry(await Week(rider, Monday), id);
        Assert.True(completed.GetProperty("isReplacement").GetBoolean());
        Assert.Equal(EnduranceId, Text(completed.GetProperty("originalWorkout"), "id"));

        copy.Sequence[0] = copy.Sequence[0] with { ErgMode = "off", DurationSeconds = 600 };
        var changed = Ride(owner, copy, new DateTimeOffset(2027, 1, 5, 12, 0, 0, TimeSpan.Zero), Guid.NewGuid(), 1);
        await Upload(rider, changed);
        Assert.Equal("choice", Text(await LinkStatus(rider, changed.Id), "state"));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Early_finish_requires_confirmation_before_completing_the_matching_calendar_entry(bool accept)
    {
        using var root = database.CreateFactory();
        using var app = WithPublishedPlan(root);
        var (owner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        await Activate(rider, owner);
        var original = (await Week(rider, Monday)).GetProperty("entries")[0];
        var entryId = original.GetProperty("id").GetGuid();
        var workout = FixtureWorkout(1, 0);
        var start = new DateTimeOffset(2027, 1, 5, 10, 0, 0, TimeSpan.Zero);
        var record = Ride(owner, workout, start, Guid.NewGuid(), 1, Guid.Parse(EnduranceId), entryId);
        record = record with { Snapshot = record.Snapshot with
        {
            Status = "endedEarly",
            ActiveSeconds = 18,
            EndedAtUtc = start.AddSeconds(18),
            UpdatedAtUtc = start.AddSeconds(18),
            Events = [new("start", 0, start), new("endEarly", 18, start.AddSeconds(18))],
        } };
        await Upload(rider, record);

        // Existing ended-early activity rows predate the match-state column and keep it null.
        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            var saved = await db.Activities.SingleAsync(activity => activity.UserId == owner && activity.Id == record.Id);
            saved.CalendarMatchState = null;
            await db.SaveChangesAsync();
        }

        var prompt = await LinkStatus(rider, record.Id);
        Assert.Equal("confirm", Text(prompt, "state"));
        Assert.Equal(entryId, Assert.Single(prompt.GetProperty("candidates").EnumerateArray()).GetProperty("id").GetGuid());
        Assert.Equal("scheduled", Text(Entry(await Week(rider, Monday), entryId), "status"));

        var path = $"/api/v1/activities/{record.Id}/calendar-link";
        using var response = await Post(rider, owner, path, accept
            ? new { entryId = (Guid?)entryId, revision = 1 }
            : new { entryId = (Guid?)null, revision = (int?)null });
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Assert.Equal(accept ? "linked" : "unplanned", Text(await LinkStatus(rider, record.Id), "state"));
        var calendarEntry = Entry(await Week(rider, Monday), entryId);
        Assert.Equal(accept ? "completed" : "scheduled", Text(calendarEntry, "status"));
        if (accept)
        {
            Assert.Equal(record.Id, calendarEntry.GetProperty("activityId").GetGuid());
            var actuals = (await Week(rider, Monday)).GetProperty("summary").GetProperty("all");
            Assert.Equal(18, actuals.GetProperty("completedDurationSeconds").GetDouble());
            Assert.Equal("endedEarly", Text((await rider.GetFromJsonAsync<JsonElement>($"/api/v1/activities/{record.Id}")).GetProperty("record")
                .GetProperty("snapshot"), "status"));
        }
        else Assert.Equal(JsonValueKind.Null, calendarEntry.GetProperty("activityId").ValueKind);
    }

    [Theory]
    [InlineData(true, false, 2)]
    [InlineData(false, false, 3)]
    [InlineData(false, true, 3)]
    public async Task Ambiguous_or_different_workouts_require_a_choice(bool hubIdentity, bool changeTarget, int expected)
    {
        using var root = database.CreateFactory();
        using var app = WithPublishedPlan(root);
        var (owner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        await Activate(rider, owner);
        var standalone = Guid.NewGuid();
        await Write(rider, owner, Calendar + "/entries", new
        {
            entryId = standalone, date = "2027-01-05",
            workout = new { kind = "hub", id = EnduranceId, version = 1 },
        });
        var workout = FixtureWorkout(1, 0);
        if (changeTarget)
            workout.Sequence![0] = workout.Sequence[0] with { Power = new TargetShape(Unit: "ftp", Target: 0.9) };
        var record = Ride(owner, workout, new DateTimeOffset(2027, 1, 5, 10, 0, 0, TimeSpan.Zero),
            Guid.NewGuid(), 1, hubIdentity ? Guid.Parse(EnduranceId) : null);
        await Upload(rider, record);
        var link = await LinkStatus(rider, record.Id);
        Assert.Equal("choice", Text(link, "state"));
        Assert.Equal(expected, link.GetProperty("candidates").GetArrayLength());
        var path = $"/api/v1/activities/{record.Id}/calendar-link";
        using (var stale = await Post(rider, owner, path, new { entryId = standalone, revision = 2 }))
            Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);

        if (changeTarget)
        {
            using var skip = await Post(rider, owner, path, new { entryId = (Guid?)null });
            Assert.Equal(HttpStatusCode.NoContent, skip.StatusCode);
            await Upload(rider, record);
            Assert.Equal("unplanned", Text(await LinkStatus(rider, record.Id), "state"));
            Assert.Equal("scheduled", Text(Entry(await Week(rider, Monday), standalone), "status"));
        }
        else
        {
            for (var i = 0; i < 2; i++)
            {
                using var chosen = await Post(rider, owner, path, new { entryId = standalone, revision = 1 });
                Assert.Equal(HttpStatusCode.NoContent, chosen.StatusCode);
            }
            Assert.Equal("linked", Text(await LinkStatus(rider, record.Id), "state"));
            Assert.Equal(record.Id, Entry(await Week(rider, Monday), standalone).GetProperty("activityId").GetGuid());
        }
    }

    private const string EnduranceId = "20000000-0000-4000-8000-000000000001";

    [Fact]
    public async Task Replacement_suggestions_rank_only_local_same_focus_workouts_and_keep_broad_search_available()
    {
        using var root = database.CreateFactory(environment: "Development");
        using var app = WithPublishedPlan(root);
        var (owner, _) = await SeedRider(app);
        var (otherOwner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        using var other = Client(app, "User", otherOwner);
        var contract = await rider.GetFromJsonAsync<JsonElement>("/openapi/v1.json");
        Assert.True(contract.GetProperty("paths").TryGetProperty(Calendar + "/entries/{id}/replacements", out _));
        Assert.True(contract.GetProperty("components").GetProperty("schemas").GetProperty("SaveLibraryRequest")
            .GetProperty("properties").TryGetProperty("trainingFocus", out _));
        await Activate(rider, owner);
        var target = (await Week(rider, Monday)).GetProperty("entries")[0];
        var targetId = target.GetProperty("id").GetGuid();

        JsonElement Definition(string name, string unit, double power)
        {
            var workout = FixtureWorkout(1, 0);
            return JsonSerializer.SerializeToElement(workout with
            {
                Name = name,
                Sequence = [workout.Sequence![0] with { Power = new TargetShape(Unit: unit, Target: power) }],
            }, WorkoutJson.Options);
        }

        var closest = await Write(rider, owner, "/api/v1/library/save",
            new { expectedRevision = 0, trainingFocus = "endurance", document = Definition("Closest", "ftp", 0.6) });
        var relative = await Write(rider, owner, "/api/v1/library/save",
            new { expectedRevision = 0, trainingFocus = "endurance", document = Definition("Known intensity", "ftp", 0.8) });
        var watts = await Write(rider, owner, "/api/v1/library/save",
            new { expectedRevision = 0, trainingFocus = "endurance", document = Definition("Absolute watts", "watts", 150) });
        await Write(rider, owner, "/api/v1/library/save",
            new { expectedRevision = 0, trainingFocus = "recovery", document = Definition("Different focus", "ftp", 0.6) });
        await Write(other, otherOwner, "/api/v1/library/save",
            new { expectedRevision = 0, trainingFocus = "endurance", document = Definition("Other rider", "ftp", 0.6) });
        using (var invalid = await Post(rider, owner, "/api/v1/library/save",
            new { expectedRevision = 0, trainingFocus = "rest", document = Definition("Invalid week focus", "ftp", 0.6) }))
            Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);

        var path = $"{Calendar}/entries/{targetId}/replacements";
        var options = await rider.GetFromJsonAsync<JsonElement>(path + "?revision=1");
        Assert.Equal(new[] { "Closest", "Known intensity", "Absolute watts" },
            options.EnumerateArray().Select(item => Text(item, "name")));
        Assert.Equal(18, options[0].GetProperty("estimatedTss").GetDouble(), 9);
        Assert.Equal(JsonValueKind.Null, options[2].GetProperty("estimatedTss").ValueKind);
        using (var foreign = await other.GetAsync(path + "?revision=1"))
            Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);

        var wattsId = watts.GetProperty("id").GetGuid();
        var savedWithoutFocusField = await Write(rider, owner, "/api/v1/library/save",
            new { id = wattsId, expectedRevision = 1, document = Definition("Absolute watts", "watts", 150) });
        Assert.Equal("endurance", Text(savedWithoutFocusField, "trainingFocus"));
        var cleared = await Write(rider, owner, "/api/v1/library/save",
            new { id = wattsId, expectedRevision = 2, trainingFocus = (string?)null, document = Definition("Absolute watts", "watts", 150) });
        Assert.Equal(JsonValueKind.Null, cleared.GetProperty("trainingFocus").ValueKind);
        await Write(rider, owner, "/api/v1/library/save",
            new { id = relative.GetProperty("id").GetGuid(), expectedRevision = 1,
                trainingFocus = "endurance", document = Definition("Known intensity", "ftp", 0.7) });
        options = await rider.GetFromJsonAsync<JsonElement>(path + "?revision=1");
        Assert.Equal(new[] { "Closest", "Known intensity" }, options.EnumerateArray().Select(item => Text(item, "name")));
        Assert.Equal(24.5, options[1].GetProperty("estimatedTss").GetDouble(), 9);

        var all = await rider.GetFromJsonAsync<JsonElement>(Calendar + "/workouts");
        var allNames = all.EnumerateArray().Select(item => Text(item, "name")).ToArray();
        Assert.Contains("Different focus", allNames);
        Assert.Contains("Absolute watts", allNames);
        Assert.Contains("Standalone workout", allNames);
        Assert.Contains("Fixture Recovery 20", allNames);
        Assert.DoesNotContain("Other rider", allNames);

        await Edit(rider, owner, targetId, "replace",
            new { revision = 1, workout = new { kind = "personal", id = closest.GetProperty("id").GetGuid(), version = 1 } });
        var updated = Entry(await Week(rider, Monday), targetId).GetProperty("workout");
        Assert.Equal("endurance", Text(updated, "focus"));
        Assert.Equal(18, updated.GetProperty("estimatedTss").GetDouble(), 9);
        options = await rider.GetFromJsonAsync<JsonElement>(path + "?revision=2");
        Assert.Equal("Fixture Endurance 30", Text(options[0], "name"));
        Assert.Equal("hub", Text(options[0], "kind"));
        Assert.DoesNotContain(options.EnumerateArray(), item => Text(item, "name") == "Closest");
    }

    [Fact]
    public async Task Plans_catalog_detail_and_active_plan_follow_one_plan_and_abandon_keeps_rides()
    {
        using var root = database.CreateFactory();
        using var app = WithPublishedPlan(root);
        var (owner, _) = await SeedRider(app);
        var (otherOwner, _) = await SeedRider(app);
        using var rider = Client(app, "Admin", owner);
        using var other = Client(app, "User", otherOwner);
        await RunSync(rider);

        var catalog = await rider.GetFromJsonAsync<JsonElement>("/api/v1/training-plans/catalog");
        var item = Assert.Single(catalog.EnumerateArray());
        Assert.Equal("Two-week calendar fixture", Text(item, "name"));
        Assert.Equal("CoreGrind synthetic fixtures", Text(item, "author"));
        var summary = item.GetProperty("summary");
        Assert.Equal(2, summary.GetProperty("weekCount").GetInt32());
        Assert.Equal(4, summary.GetProperty("sessionCount").GetInt32());
        Assert.Equal(3000, summary.GetProperty("averageWeeklyDurationSeconds").GetDouble());
        Assert.False(summary.GetProperty("tssComplete").GetBoolean());
        Assert.Equal([600d, 1500, 0, 0, 0, 0, 900], summary.GetProperty("averageDayDurationSeconds")
            .EnumerateArray().Select(day => day.GetDouble()));

        var detail = await rider.GetFromJsonAsync<JsonElement>($"/api/v1/training-plans/{HubPlan}/versions/1");
        Assert.True(detail.GetProperty("canActivate").GetBoolean());
        var weeks = detail.GetProperty("blocks")[0].GetProperty("weeks");
        Assert.Equal(2, weeks.GetArrayLength());
        var firstWeek = weeks[0];
        Assert.Equal(4800, firstWeek.GetProperty("totals").GetProperty("durationSeconds").GetDouble());
        Assert.Equal(new[] { 2, 2, 7 }, firstWeek.GetProperty("sessions").EnumerateArray()
            .Select(session => session.GetProperty("dayOfWeek").GetInt32()));
        Assert.Equal(2, detail.GetProperty("profiles").GetArrayLength());
        using (var missing = await rider.GetAsync($"/api/v1/training-plans/{HubPlan}/versions/9"))
            Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);

        Assert.Equal(JsonValueKind.Null, (await ActivePlan(rider, Monday)).ValueKind);
        await Write(rider, owner, Activation, new { activationId = Guid.NewGuid(), startDate = Monday });
        using (var second = await Post(rider, owner, Activation, new { activationId = Guid.NewGuid(), startDate = FollowingMonday }))
            Assert.Equal(HttpStatusCode.Conflict, second.StatusCode);
        // Another rider can still follow the same plan.
        await Write(other, otherOwner, Activation, new { activationId = Guid.NewGuid(), startDate = Monday });

        var active = await ActivePlan(rider, "2027-01-03");
        Assert.Equal(0, active.GetProperty("currentWeek").GetInt32());
        active = await ActivePlan(rider, "2027-01-11");
        Assert.Equal(2, active.GetProperty("currentWeek").GetInt32());
        active = await ActivePlan(rider, "2027-01-05");
        Assert.Equal(1, active.GetProperty("currentWeek").GetInt32());
        Assert.Equal(2, active.GetProperty("weekCount").GetInt32());
        Assert.Equal("endurance", Text(active, "weekFocus"));
        Assert.Equal(4, active.GetProperty("sessionCount").GetInt32());
        Assert.Equal("2027-01-05", Text(active.GetProperty("next"), "date"));
        Assert.Equal([0d, 3000, 0, 0, 0, 0, 1800], active.GetProperty("weekDayDurationSeconds")
            .EnumerateArray().Select(day => day.GetDouble()));
        Assert.Equal(JsonValueKind.Null, (await ActivePlan(rider, "2027-01-18")).ValueKind);

        var week = await Week(rider, Monday);
        var entry = week.GetProperty("entries")[0];
        var entryId = entry.GetProperty("id").GetGuid();
        var workout = WorkoutJson.Read(week.GetProperty("profiles")[entry.GetProperty("profileKey").GetInt32()].GetRawText())!;
        var ride = Ride(owner, workout, new DateTimeOffset(2027, 1, 5, 10, 0, 0, TimeSpan.Zero),
            Guid.Parse(EnduranceId), 1, Guid.Parse(EnduranceId), entryId);
        await Upload(rider, ride);
        Assert.Equal("linked", Text(await LinkStatus(rider, ride.Id), "state"));
        Assert.Equal(1, (await ActivePlan(rider, "2027-01-05")).GetProperty("completedSessionCount").GetInt32());

        var planId = active.GetProperty("id").GetGuid();
        using (var foreign = await Post(other, otherOwner, $"{Calendar}/plans/{planId}/abandon", new { }))
            Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        var abandoned = await Write(rider, owner, $"{Calendar}/plans/{planId}/abandon", new { });
        Assert.Equal(4, abandoned.GetProperty("removedSessions").GetInt32());
        Assert.Equal(JsonValueKind.Null, (await ActivePlan(rider, "2027-01-05")).ValueKind);
        Assert.Empty((await Week(rider, Monday)).GetProperty("entries").EnumerateArray());
        Assert.Empty((await Week(rider, Monday)).GetProperty("plans").EnumerateArray());
        Assert.Equal("unplanned", Text(await LinkStatus(rider, ride.Id), "state"));
        using (var again = await Post(rider, owner, $"{Calendar}/plans/{planId}/abandon", new { }))
            Assert.Equal(HttpStatusCode.NotFound, again.StatusCode);
        Assert.Single((await Week(other, Monday)).GetProperty("plans").EnumerateArray());
        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            Assert.True(await db.Activities.AnyAsync(activity => activity.Id == ride.Id));
        }

        // Abandoning frees the rider to start a plan again, including the same one.
        await Write(rider, owner, Activation, new { activationId = Guid.NewGuid(), startDate = FollowingMonday });
        Assert.Equal(FollowingMonday, Text(await ActivePlan(rider, FollowingMonday), "startDate"));
    }

    private static async Task<JsonElement> ActivePlan(HttpClient client, string today) =>
        (await client.GetFromJsonAsync<JsonElement>($"{Calendar}/active-plan?today={today}")).GetProperty("plan");

    private static WebApplicationFactory<Program> WithPublishedPlan(AccountFactory root) =>
        Configure(root, Source(), request => request.AbsolutePath.EndsWith("/changes", StringComparison.Ordinal)
            ? Cursor(request) == 0 ? Page(1, [Event(1, "plan", "published", HubPlan, 1)]) : Page(1, [])
            : Json(HttpStatusCode.OK, Fixture(1)));

    private static async Task Activate(HttpClient rider, string owner)
    {
        await RunSync(rider);
        await Write(rider, owner, Activation, new { activationId = Guid.NewGuid(), startDate = Monday });
    }

    private static WorkoutDocument FixtureWorkout(int revision, int index) =>
        WorkoutJson.Read(Fixture(revision)["workouts"]![index]!["definition"]!.ToJsonString())!;

    private static ActivityRecording Ride(string owner, WorkoutDocument workout, DateTimeOffset start, Guid workoutId,
        long revision, Guid? hubId = null, Guid? entryId = null, string timeZone = "UTC")
    {
        var sample = ActivityFitTests.Recording(false);
        var duration = WorkoutCompiler.Compile(workout).DurationSeconds;
        var end = start.AddSeconds(duration);
        return sample with
        {
            OwnerId = owner, Name = workout.Name!, VirtualDistance = null, Mode = "manual",
            Snapshot = sample.Snapshot with
            {
                OwnerId = owner, Workout = workout, WorkoutId = workoutId, WorkoutRevision = revision,
                HubWorkoutId = hubId, CalendarEntryId = entryId, TimeZone = timeZone,
                PreparedAtUtc = start, StartedAtUtc = start, EndedAtUtc = end, UpdatedAtUtc = end,
                ActiveSeconds = duration, Events = [new("start", 0, start), new("complete", duration, end)],
            },
        };
    }

    private static ActivityRecording SteadyPower(ActivityRecording record, double powerWatts, double ftpWatts)
    {
        var sourceId = "dev-test-power";
        var snapshot = record.Snapshot with { FtpWatts = ftpWatts };
        var samples = Enumerable.Range(0, (int)snapshot.ActiveSeconds + 1).Select(second => new ActivitySample
        {
            SourceId = sourceId, ObservedAtUtc = snapshot.StartedAtUtc!.Value.AddSeconds(second),
            ActiveSeconds = second, ContinuityId = "dev-test-continuity", PowerWatts = powerWatts,
            HeartRateBpm = null, CadenceRpm = null,
        }).ToArray();
        return record with
        {
            Mode = "sensors", Snapshot = snapshot,
            Telemetry = new(1, [new(sourceId, "Synthetic test power", "physical", ["powerWatts"])], [], samples),
        };
    }

    private static Task<JsonElement> Upload(HttpClient rider, ActivityRecording record) =>
        Write(rider, record.OwnerId, $"/api/v1/activities/{record.Id}/sync",
            JsonSerializer.Deserialize<JsonElement>(ActivityRules.Write(record)));

    private static Task<JsonElement> LinkStatus(HttpClient rider, Guid activity) =>
        rider.GetFromJsonAsync<JsonElement>($"/api/v1/activities/{activity}/calendar-link");

    private static async Task<(string Owner, Guid Workout)> SeedRider(WebApplicationFactory<Program> app)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var owner = Guid.NewGuid().ToString();
        db.Users.Add(new AccountUser { Id = owner, UserName = owner, SecurityStamp = owner });
        var workout = new LibraryEntry
        {
            UserId = owner, Name = "Standalone workout", NormalizedName = "STANDALONE WORKOUT", DurationSeconds = 1800,
            DefinitionJson = Fixture(1)["workouts"]![0]!["definition"]!.ToJsonString(),
            CreatedAtUtc = DateTimeOffset.UtcNow, UpdatedAtUtc = DateTimeOffset.UtcNow,
        };
        db.LibraryEntries.Add(workout);
        await db.SaveChangesAsync();
        return (owner, workout.Id);
    }

    private static async Task<HttpResponseMessage> Post(HttpClient client, string owner, string path, object payload)
    {
        var csrf = await client.GetFromJsonAsync<JsonElement>("/api/v1/account/csrf");
        using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(payload) };
        request.Headers.Add("X-CSRF-TOKEN", Text(csrf, "token"));
        request.Headers.Add("X-CoreGrind-Owner", owner);
        return await client.SendAsync(request);
    }

    private static async Task<JsonElement> Write(HttpClient client, string owner, string path, object payload)
    {
        using var response = await Post(client, owner, path, payload);
        Assert.True(response.IsSuccessStatusCode, $"{response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task Edit(HttpClient client, string owner, Guid id, string action, object payload)
    {
        using var response = await Post(client, owner, $"{Calendar}/entries/{id}/{action}", payload);
        Assert.True(response.StatusCode == HttpStatusCode.NoContent,
            $"{response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
    }

    private static async Task<Dictionary<Guid, string>> Events(HttpClient client, string url)
    {
        var feed = (await client.GetStringAsync(url)).Replace("\r\n ", "", StringComparison.Ordinal);
        return feed.Split("BEGIN:VEVENT", StringSplitOptions.None).Skip(1)
            .ToDictionary(item => Guid.Parse(item.Split("UID:")[1].Split('@')[0]));
    }

    private static int Sequence(string calendarEvent) =>
        int.Parse(calendarEvent.Split("SEQUENCE:")[1].Split('\r')[0], System.Globalization.CultureInfo.InvariantCulture);

    private static string Source() => $"http://hub.example.invalid/{Guid.NewGuid():N}/";
    private static string Text(JsonElement json, string property) => json.GetProperty(property).GetString()!;
    private static Task<JsonElement> Week(HttpClient client, string date) =>
        client.GetFromJsonAsync<JsonElement>($"{Calendar}?weekStart={date}");
    private static JsonElement Entry(JsonElement week, Guid id) =>
        Assert.Single(week.GetProperty("entries").EnumerateArray(), item => item.GetProperty("id").GetGuid() == id);
}
