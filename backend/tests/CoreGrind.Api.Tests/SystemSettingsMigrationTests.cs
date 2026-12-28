using CoreGrind.Infrastructure.Accounts;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class SystemSettingsMigrationTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    [Fact]
    public async Task Production_startup_upgrades_an_existing_database_before_serving_requests()
    {
        using (var previous = database.CreateFactory())
        using (var scope = previous.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
            await db.GetService<IMigrator>().MigrateAsync("20261204135709_AddEmailTemplates");
            await db.Database.ExecuteSqlRawAsync("UPDATE registration_policy SET open_registration = TRUE WHERE id = 1");
        }

        using var production = database.CreateFactory(environment: "Production");
        using var client = production.CreateClient(new() { BaseAddress = new Uri("https://localhost") });
        using var health = await client.GetAsync("/health");
        Assert.Equal(HttpStatusCode.OK, health.StatusCode);
        var instance = await client.GetFromJsonAsync<JsonElement>("/api/v1/instance");
        Assert.Equal(JsonValueKind.Null, instance.GetProperty("name").ValueKind);

        using var restarted = database.CreateFactory(environment: "Production");
        using var restartedScope = restarted.Services.CreateScope();
        var current = restartedScope.ServiceProvider.GetRequiredService<AccountDbContext>();
        Assert.Empty(await current.Database.GetPendingMigrationsAsync());
        var registration = await current.SystemSettings.SingleAsync(setting => setting.Key == SystemSetting.OpenRegistrationKey);
        Assert.Equal("true", registration.ValueJson);
    }

    [Fact]
    public void Configured_but_unreachable_database_prevents_startup()
    {
        using var factory = database.CreateFactory(connection: "Host=127.0.0.1;Port=1;Database=unavailable;Username=test;Timeout=1");
        Assert.ThrowsAny<NpgsqlException>(() => factory.CreateClient());
    }

    [Theory]
    [InlineData(true, "true")]
    [InlineData(false, "false")]
    [InlineData(null, null)]
    public async Task Upgrade_and_rollback_preserve_registration_override(bool? open, string? expectedJson)
    {
        const string previousMigration = "20261204135709_AddEmailTemplates";
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(previousMigration);
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"UPDATE registration_policy SET open_registration = {open}::boolean WHERE id = 1");

        await migrator.MigrateAsync();
        var setting = await db.SystemSettings.SingleAsync(setting => setting.Key == SystemSetting.OpenRegistrationKey);
        Assert.Equal(expectedJson, setting.ValueJson);

        await migrator.MigrateAsync(previousMigration);
        var restored = await db.Database.SqlQuery<bool?>(
            $"""SELECT open_registration AS "Value" FROM registration_policy WHERE id = 1""").SingleAsync();
        Assert.Equal(open, restored);
    }

    [Fact]
    public async Task Public_instance_info_returns_only_the_optional_name()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient(new() { BaseAddress = new Uri("https://localhost") });
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        await db.Database.MigrateAsync();

        var initial = await client.GetFromJsonAsync<Dictionary<string, string?>>("/api/v1/instance");
        Assert.Null(Assert.Single(initial!).Value);
        Assert.True(initial!.ContainsKey("name"));

        var setting = await db.SystemSettings.SingleAsync(setting => setting.Key == SystemSetting.InstanceNameKey);
        setting.ValueJson = "\" Svettogrottan \"";
        await db.SaveChangesAsync();

        var named = await client.GetFromJsonAsync<Dictionary<string, string?>>("/api/v1/instance");
        Assert.Equal("Svettogrottan", Assert.Single(named!).Value);

        setting.ValueJson = "true";
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
    }

    [Fact]
    public async Task Admin_can_change_and_clear_the_public_name_with_csrf()
    {
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        await db.Database.MigrateAsync();
        await db.SystemSettings.Where(setting => setting.Key == SystemSetting.OpenRegistrationKey)
            .ExecuteUpdateAsync(setters => setters.SetProperty(setting => setting.ValueJson, "true"));
        using var admin = factory.CreateClient();
        using var rider = factory.CreateClient();
        using var anonymous = factory.CreateClient();
        const string endpoint = "/api/v1/account/instance";
        const string publicEndpoint = "/api/v1/instance";
        const string password = "Synthetic instance settings fixture 39";
        var proposed = new { name = "  Svettogrottan 🏠  " };

        using var signedOut = await EmailTests.Post(anonymous, "instance", proposed);
        Assert.Equal(HttpStatusCode.Unauthorized, signedOut.StatusCode);
        foreach (var (client, email) in new[]
        {
            (admin, "instance-admin@example.invalid"),
            (rider, "instance-rider@example.invalid"),
        })
        {
            using var registered = await EmailTests.Post(client, "register", new { email, password, confirmPassword = password });
            registered.EnsureSuccessStatusCode();
        }

        using var forbidden = await EmailTests.Post(rider, "instance", proposed);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        using var noCsrf = await admin.PostAsJsonAsync(endpoint, proposed);
        Assert.Equal(HttpStatusCode.BadRequest, noCsrf.StatusCode);

        using var saved = await EmailTests.Post(admin, "instance", proposed);
        saved.EnsureSuccessStatusCode();
        Assert.Equal("Svettogrottan 🏠", (await saved.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("name").GetString());
        foreach (var invalid in new[] { null, new string('x', 81), "Two\nlines", "Control\0character" })
        {
            using var rejected = await EmailTests.Post(admin, "instance", new { name = invalid });
            Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);
        }
        Assert.Equal("Svettogrottan 🏠", (await anonymous.GetFromJsonAsync<JsonElement>(publicEndpoint)).GetProperty("name").GetString());

        using var cleared = await EmailTests.Post(admin, "instance", new { name = "   " });
        cleared.EnsureSuccessStatusCode();
        Assert.Equal(JsonValueKind.Null, (await anonymous.GetFromJsonAsync<JsonElement>(publicEndpoint)).GetProperty("name").ValueKind);
    }
}
