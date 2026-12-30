using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using CoreGrind.Api.Fitness;
using CoreGrind.Core.Fitness;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.AspNetCore.Mvc.Testing;
using System.Data.Common;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class FitImportEndpointTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    [Fact]
    public async Task Import_reuses_identical_files_guards_overlaps_and_feeds_fitness_views()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        using var other = factory.CreateClient();
        await Register(rider);
        await Register(other);
        var start = DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.AddDays(-2).ToUnixTimeSeconds());
        var file = FitFiles.Ride(start, 900, second => (ushort)(second is >= 300 and < 360 ? 400 : 200));

        var first = await Import(rider, file);
        Assert.Equal(HttpStatusCode.OK, first.Status);
        var id = first.Body.GetProperty("id").GetString();
        Assert.False(first.Body.GetProperty("duplicate").GetBoolean());

        var listedBeforeOtherImport = await rider.GetFromJsonAsync<JsonElement>("/api/v1/activities");
        var listedRide = listedBeforeOtherImport.GetProperty("items").EnumerateArray()
            .Single(item => item.GetProperty("id").GetGuid() == Guid.Parse(id!));
        var weekStart = DateOnly.FromDateTime(start.UtcDateTime);
        weekStart = weekStart.AddDays(-((int)weekStart.DayOfWeek + 6) % 7);
        var calendarWeek = await rider.GetFromJsonAsync<JsonElement>(
            $"/api/v1/training-calendar?weekStart={weekStart:yyyy-MM-dd}");
        var calendarRide = calendarWeek.GetProperty("rides").EnumerateArray()
            .Single(item => item.GetProperty("id").GetGuid() == Guid.Parse(id!));
        Assert.Equal(listedRide.GetProperty("trainingStressScore").ValueKind,
            calendarRide.GetProperty("tss").ValueKind);
        if (listedRide.GetProperty("trainingStressScore").ValueKind == JsonValueKind.Number)
            Assert.Equal(listedRide.GetProperty("trainingStressScore").GetDouble(),
                calendarRide.GetProperty("tss").GetDouble());

        var again = await Import(rider, file);
        Assert.Equal(HttpStatusCode.OK, again.Status);
        Assert.True(again.Body.GetProperty("duplicate").GetBoolean());
        Assert.Equal(id, again.Body.GetProperty("id").GetString());

        var elsewhere = await Import(other, file);
        Assert.Equal(HttpStatusCode.OK, elsewhere.Status);
        Assert.NotEqual(id, elsewhere.Body.GetProperty("id").GetString());

        var overlapping = FitFiles.Ride(start.AddMinutes(1), 900, _ => 210);
        var rejected = await Import(rider, overlapping);
        Assert.Equal(HttpStatusCode.Conflict, rejected.Status);
        Assert.Equal(id, rejected.Body.GetProperty("overlaps")[0].GetProperty("id").GetString());
        var confirmed = await Import(rider, overlapping, confirm: true);
        Assert.Equal(HttpStatusCode.OK, confirmed.Status);

        var invalid = await Import(rider, "not a fit file"u8.ToArray());
        Assert.Equal(HttpStatusCode.BadRequest, invalid.Status);

        var listed = await rider.GetFromJsonAsync<JsonElement>("/api/v1/activities");
        Assert.Equal(2, listed.GetProperty("total").GetInt32());
        Assert.Equal(file, await rider.GetByteArrayAsync($"/api/v1/activities/{id}/fit"));

        var curve = await rider.GetFromJsonAsync<JsonElement>("/api/v1/fitness/power-curve?days=30");
        var minute = curve.GetProperty("points").EnumerateArray()
            .Single(point => point.GetProperty("durationSeconds").GetInt32() == 60);
        Assert.InRange(minute.GetProperty("averageWatts").GetDouble(), 395, 400);
        Assert.Equal(id, minute.GetProperty("activityId").GetString());

        var load = await rider.GetFromJsonAsync<JsonElement>("/api/v1/fitness/load");
        Assert.Equal(90, load.GetProperty("days").GetArrayLength());
    }

    [Fact]
    public async Task Rides_saved_with_older_metrics_are_recalculated()
    {
        using var factory = database.CreateFactory();
        using var rider = factory.CreateClient();
        await Register(rider);
        var start = DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.AddDays(-1).ToUnixTimeSeconds());
        var imported = await Import(rider, FitFiles.Ride(start, 600, _ => 230));
        Assert.Equal(HttpStatusCode.OK, imported.Status);
        var id = Guid.Parse(imported.Body.GetProperty("id").GetString()!);

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        await db.Activities.Where(a => a.Id == id).ExecuteUpdateAsync(set => set
            .SetProperty(a => a.MetricsVersion, 0)
            .SetProperty(a => a.PowerCurveJson, (string?)null));

        Assert.True(await ActivityFitness.RecalculateAll(db, CancellationToken.None) >= 1);
        var ride = await db.Activities.AsNoTracking().SingleAsync(a => a.Id == id);
        Assert.Equal(ActivityFitnessMetrics.CurrentVersion, ride.MetricsVersion);
        Assert.Equal(230, ActivityFitnessMetrics.ReadCurve(ride.PowerCurveJson)
            .Single(point => point.DurationSeconds == 60).AverageWatts, 6);
    }

    [Fact]
    public async Task Duplicate_import_projects_only_the_response_fields()
    {
        var capture = new ActivitySelectCapture();
        using var root = database.CreateFactory();
        using var factory = root.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            services.AddDbContext<AccountDbContext>(options => options.AddInterceptors(capture))));
        using var rider = factory.CreateClient();
        await Register(rider);
        var file = FitFiles.Ride(DateTimeOffset.UtcNow.AddDays(-3), 600, _ => 220);
        Assert.Equal(HttpStatusCode.OK, (await Import(rider, file)).Status);

        capture.Clear();
        var duplicate = await Import(rider, file);
        Assert.Equal(HttpStatusCode.OK, duplicate.Status);
        Assert.True(duplicate.Body.GetProperty("duplicate").GetBoolean());

        var activitySelects = capture.Commands.Where(command =>
            command.Contains("FROM \"activities\"", StringComparison.OrdinalIgnoreCase) ||
            command.Contains("FROM activities", StringComparison.OrdinalIgnoreCase)).ToArray();
        Assert.NotEmpty(activitySelects);
        Assert.All(activitySelects, command =>
        {
            Assert.DoesNotContain("recording", command, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("fit_file", command, StringComparison.OrdinalIgnoreCase);
        });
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

    private static async Task<(HttpStatusCode Status, JsonElement Body)> Import(HttpClient client, byte[] file,
        bool confirm = false)
    {
        using var content = new ByteArrayContent(file);
        content.Headers.ContentType = new MediaTypeHeaderValue("application/vnd.ant.fit");
        using var response = await client.PostAsync($"/api/v1/activities/import{(confirm ? "?confirmOverlap=true" : "")}", content);
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone());
    }

    private static async Task Register(HttpClient client)
    {
        const string password = "Test passphrase for FIT import fixture";
        using var registration = await EmailTests.Post(client, "register",
            new { email = $"{Guid.NewGuid():N}@example.invalid", password, confirmPassword = password });
        registration.EnsureSuccessStatusCode();
        var ownerId = (await registration.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        client.DefaultRequestHeaders.Add("X-CoreGrind-Owner", ownerId);
        var csrf = await client.GetFromJsonAsync<JsonElement>("/api/v1/account/csrf");
        client.DefaultRequestHeaders.Add("X-CSRF-TOKEN", csrf.GetProperty("token").GetString());
    }
}
