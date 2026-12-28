using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text.Json;
using CoreGrind.Api.Accounts;
using CoreGrind.Api.InstanceReporting;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using CoreGrind.Infrastructure.Security;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class InstanceSetupTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string Path = "/api/v1/account/";
    private const string Token = "test-only-setup-token-f1d177d3a4164e87";
    private const string Email = "operator@example.invalid";
    private const string TestEmail = "smtp-test@example.invalid";
    private const string Password = "Synthetic operator password 987";

    [Fact]
    public async Task Fresh_setup_locks_registration_tests_email_and_creates_exactly_one_admin()
    {
        using var root = database.CreateFactory(requireInstanceSetup: true);
        using var missing = root.CreateClient();
        var missingConfiguration = await SetupConfiguration(missing);
        Assert.Equal("configurationRequired", missingConfiguration.GetProperty("state").GetString());
        Assert.False(missingConfiguration.GetProperty("setupTokenConfigured").GetBoolean());
        Assert.False(missingConfiguration.GetProperty("encryptionKeyConfigured").GetBoolean());
        using var blocked = await EmailTests.Post(missing, "register", new { email = Email, password = Password, confirmPassword = Password });
        Assert.Equal(HttpStatusCode.Forbidden, blocked.StatusCode);

        using var incomplete = root.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            services.AddSingleton(new SetupToken(Token));
            services.AddSingleton(new InstanceEncryption("  "));
        }));
        using var tokenOnly = incomplete.CreateClient();
        var keyMissing = await SetupConfiguration(tokenOnly);
        Assert.Equal("configurationRequired", keyMissing.GetProperty("state").GetString());
        Assert.True(keyMissing.GetProperty("setupTokenConfigured").GetBoolean());
        Assert.False(keyMissing.GetProperty("encryptionKeyConfigured").GetBoolean());
        using var noKey = await EmailTests.Post(tokenOnly, "setup/unlock", new { token = Token });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, noKey.StatusCode);
        Assert.Contains("COREGRIND_ENCRYPTION_KEY", await noKey.Content.ReadAsStringAsync());

        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var configured = root.WithWebHostBuilder(builder =>
        {
            builder.ConfigureAppConfiguration((_, values) => values.AddInMemoryCollection(
                new Dictionary<string, string?> { ["COREGRIND_SMTP_HOST"] = "" }));
            builder.ConfigureTestServices(services =>
            {
                services.AddSingleton(new SetupToken(Token));
                services.AddSingleton(new InstanceEncryption("synthetic setup secret with spaces!"));
            });
        });
        using var first = configured.CreateClient();
        using var second = configured.CreateClient();
        Assert.Equal("locked", await SetupStatus(first));
        using var unsigned = await first.PostAsJsonAsync(Path + "setup/unlock", new { token = Token });
        Assert.Equal(HttpStatusCode.BadRequest, unsigned.StatusCode);
        using var invalid = await EmailTests.Post(first, "setup/unlock", new { token = Token + "-wrong" });
        Assert.Equal(HttpStatusCode.Forbidden, invalid.StatusCode);
        using var unlocked = await EmailTests.Post(first, "setup/unlock", new { token = Token });
        Assert.Equal(HttpStatusCode.OK, unlocked.StatusCode);

        var smtp = new SmtpSettings("127.0.0.1", ((IPEndPoint)listener.LocalEndpoint).Port, "None", false, null, null,
            "sender@example.invalid", 5000);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var received = EmailTests.Receive(listener, TestEmail, timeout.Token);
        using var test = await EmailTests.Post(first, "setup/test-email", new { token = Token, email = TestEmail, smtp });
        test.EnsureSuccessStatusCode();
        Assert.Contains("CoreGrind test email", await received);
        var proof = (await test.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("proof").GetString();
        var finish = new
        {
            token = Token, proof, smtp, testEmail = TestEmail, email = Email, password = Password, confirmPassword = Password,
            instanceName = "Test instance", openRegistration = false, usageMetrics = false,
        };
        using var changed = await EmailTests.Post(first, "setup/finish", finish with { testEmail = "changed@example.invalid" });
        Assert.Equal(HttpStatusCode.BadRequest, changed.StatusCode);
        var responses = await Task.WhenAll(EmailTests.Post(first, "setup/finish", finish),
            EmailTests.Post(second, "setup/finish", finish));
        using var accepted = Assert.Single(responses, response => response.StatusCode == HttpStatusCode.Accepted);
        using var conflict = Assert.Single(responses, response => response.StatusCode == HttpStatusCode.Conflict);
        Assert.Equal("complete", await SetupStatus(first));

        using var beforeConfirmation = await EmailTests.Post(first, "login", new { email = Email, password = Password });
        Assert.Equal(HttpStatusCode.Unauthorized, beforeConfirmation.StatusCode);
        using var confirmed = await TestConfirmationMail.CompleteRegistrationAsync(first, "register", finish, accepted);
        confirmed.EnsureSuccessStatusCode();
        Assert.True((await confirmed.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("isAdmin").GetBoolean());
        Assert.Equal("Test instance", (await first.GetFromJsonAsync<JsonElement>("/api/v1/instance")).GetProperty("name").GetString());
        using var member = configured.CreateClient();
        using var registration = await EmailTests.Post(member, "register",
            new { email = "member@example.invalid", password = Password, confirmPassword = Password });
        Assert.Equal(HttpStatusCode.Forbidden, registration.StatusCode);
        await using var scope = configured.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        Assert.Equal(1, await db.Users.CountAsync());
        Assert.Equal("false", (await db.SystemSettings.FindAsync(HubMetrics.EnabledKey))!.ValueJson);
        Assert.Equal(smtp.Port, (await scope.ServiceProvider.GetRequiredService<SmtpConfiguration>().ReadAsync(timeout.Token))!.Port);
        Assert.Equal("complete", await SetupStatus(missing));
    }

    [Fact]
    public void Earlier_ciphertext_is_readable_with_the_original_environment_value()
    {
        var encryption = new InstanceEncryption("KioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKio=");
        const string payload = "ARUVFRUVFRUVFRUVFZxkaT5+73v24oKnPe9ablwUtrX3T/rRR5FKXBQu";
        Assert.Equal("legacy secret", encryption.Unprotect(payload, "fixture context"u8));
    }

    [Fact]
    public async Task Database_smtp_password_can_move_with_the_environment_key_and_can_be_replaced()
    {
        using var root = database.CreateFactory(requireInstanceSetup: true);
        await using var scope = root.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        const string key = " Synthetic SMTP secret — with spaces and punctuation! ";
        var configuration = new ConfigurationBuilder().Build();
        var writer = new SmtpConfiguration(configuration, db, new InstanceEncryption(key));
        var settings = new SmtpSettings("smtp.example.invalid", 587, "StartTls", true, "mail-account", "test-smtp-password", Email);
        await writer.SaveAsync(settings, CancellationToken.None);
        var first = await StoredJson();
        Assert.DoesNotContain(settings.Password!, first);
        await writer.SaveAsync(settings, CancellationToken.None);
        Assert.NotEqual(first, await StoredJson());

        var restored = new SmtpConfiguration(configuration, db, new InstanceEncryption(key));
        Assert.Equal(settings, await restored.ReadAsync(CancellationToken.None));
        var trimmed = new SmtpConfiguration(configuration, db, new InstanceEncryption(key.Trim()));
        Assert.Null(await trimmed.ReadAsync(CancellationToken.None));
        var status = await restored.StatusAsync(false, CancellationToken.None);
        Assert.True(status.Configured);
        Assert.True(status.PasswordStored);
        Assert.Null(status.Settings!.Password);

        await db.Database.ExecuteSqlRawAsync("""
            UPDATE system_settings SET value = jsonb_set(value, ARRAY['Host'], '"other.example.invalid"'::jsonb)
            WHERE key = 'email.smtp'
            """);
        Assert.Null(await restored.ReadAsync(CancellationToken.None));
        await restored.SaveAsync(settings, CancellationToken.None);

        var wrongKey = new SmtpConfiguration(configuration, db,
            new InstanceEncryption(Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))));
        Assert.Null(await wrongKey.ReadAsync(CancellationToken.None));
        Assert.Contains("cannot read", (await wrongKey.StatusAsync(false, CancellationToken.None)).Error);
        var replacement = settings with { Password = "replacement-smtp-password" };
        await wrongKey.SaveAsync(replacement, CancellationToken.None);
        Assert.Equal(replacement, await wrongKey.ReadAsync(CancellationToken.None));
        Assert.Null(await restored.ReadAsync(CancellationToken.None));

        Task<string?> StoredJson() => db.SystemSettings.Where(setting => setting.Key == "email.smtp")
            .Select(setting => setting.ValueJson).SingleAsync();
    }

    private static Task<JsonElement> SetupConfiguration(HttpClient client) =>
        client.GetFromJsonAsync<JsonElement>(Path + "setup");

    private static async Task<string?> SetupStatus(HttpClient client) =>
        (await SetupConfiguration(client)).GetProperty("state").GetString();
}
