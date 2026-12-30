using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using CoreGrind.Api.Accounts;
using CoreGrind.Core.Profiles;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class EmailPreferenceTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string Path = "/api/v1/account/email-preferences";
    private const string Password = "A long test passphrase 42";

    [Fact]
    public async Task New_account_reads_all_categories_as_enabled()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        await Register(client);

        var preferences = await client.GetFromJsonAsync<JsonElement>(Path);
        Assert.True(preferences.GetProperty("accountSecurity").GetProperty("enabled").GetBoolean());
        Assert.True(preferences.GetProperty("trainingMilestones").GetProperty("enabled").GetBoolean());
        Assert.True(preferences.GetProperty("trainingReminders").GetProperty("enabled").GetBoolean());
        Assert.True(preferences.GetProperty("coreGrindNews").GetProperty("enabled").GetBoolean());
    }

    [Fact]
    public async Task Change_persists_across_sign_in_and_other_categories_stay_enabled()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        var email = NewEmail();
        await Register(client, email);
        Assert.Equal(HttpStatusCode.OK, (await Save(client, "trainingMilestones", false)).StatusCode);

        using var signedInAgain = factory.CreateClient();
        using var login = await Post(signedInAgain, "login", new { email, password = Password, rememberMe = false });
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        var preferences = await signedInAgain.GetFromJsonAsync<JsonElement>(Path);
        Assert.False(preferences.GetProperty("trainingMilestones").GetProperty("enabled").GetBoolean());
        Assert.True(preferences.GetProperty("trainingReminders").GetProperty("enabled").GetBoolean());
        Assert.True(preferences.GetProperty("coreGrindNews").GetProperty("enabled").GetBoolean());
        Assert.Equal(HttpStatusCode.OK, (await Save(signedInAgain, "trainingMilestones", true)).StatusCode);
    }

    [Fact]
    public async Task Preference_changes_are_isolated_between_users()
    {
        using var factory = database.CreateFactory();
        using var first = factory.CreateClient();
        using var second = factory.CreateClient();
        await Register(first);
        await Register(second);
        Assert.Equal(HttpStatusCode.OK, (await Save(first, "trainingReminders", false)).StatusCode);

        var firstPreferences = await first.GetFromJsonAsync<JsonElement>(Path);
        var secondPreferences = await second.GetFromJsonAsync<JsonElement>(Path);
        Assert.False(firstPreferences.GetProperty("trainingReminders").GetProperty("enabled").GetBoolean());
        Assert.True(secondPreferences.GetProperty("trainingReminders").GetProperty("enabled").GetBoolean());
    }

    [Fact]
    public async Task Endpoints_require_authentication_csrf_and_matching_owner()
    {
        using var factory = database.CreateFactory();
        using var anonymous = factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync(Path)).StatusCode);
        using var anonymousPost = await Post(anonymous, "email-preferences", new { category = "trainingMilestones", enabled = false });
        Assert.Equal(HttpStatusCode.Unauthorized, anonymousPost.StatusCode);

        using var client = factory.CreateClient();
        await Register(client);
        using var noCsrf = await client.PostAsJsonAsync(Path, new { category = "trainingMilestones", enabled = false });
        Assert.Equal(HttpStatusCode.BadRequest, noCsrf.StatusCode);
        var (ownerId, token) = await Identity(client);
        foreach (var owner in new[] { null, "another-owner" })
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, Path)
            {
                Content = JsonContent.Create(new { category = "trainingMilestones", enabled = false }),
            };
            request.Headers.Add("X-CSRF-TOKEN", token);
            if (owner is not null) request.Headers.Add("X-CoreGrind-Owner", owner);
            using var response = await client.SendAsync(request);
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        }
        using var confirmedOwner = await Save(client, "trainingMilestones", false, ownerId);
        Assert.Equal(HttpStatusCode.OK, confirmedOwner.StatusCode);
    }

    [Theory]
    [InlineData("unknown", false)]
    [InlineData("accountSecurity", false)]
    public async Task Unsupported_categories_are_rejected_without_writing(string category, bool enabled)
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        await Register(client);
        using var response = await Save(client, category, enabled);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        using var scope = factory.Services.CreateScope();
        Assert.Empty(await scope.ServiceProvider.GetRequiredService<AccountDbContext>().EmailPreferences.ToListAsync());
    }

    [Fact]
    public async Task Missing_fields_are_rejected_without_writing()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        await Register(client);
        foreach (var body in new object[] { new { enabled = false }, new { category = "trainingMilestones" } })
        {
            using var response = await Post(client, "email-preferences", body);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }
        using var scope = factory.Services.CreateScope();
        Assert.Empty(await scope.ServiceProvider.GetRequiredService<AccountDbContext>().EmailPreferences.ToListAsync());
    }

    [Fact]
    public async Task Concurrent_first_writes_do_not_fail()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        await Register(client);
        var writes = await Task.WhenAll(
            Save(client, "coreGrindNews", false), Save(client, "coreGrindNews", true));
        Assert.All(writes, response => Assert.Equal(HttpStatusCode.OK, response.StatusCode));
    }

    [Fact]
    public async Task Saving_email_preferences_does_not_change_profile_revision()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        await Register(client);
        var values = new ProfileValues
        {
            FirstName = "Riley", LastName = "Rider", CountryCode = "SE",
            FtpWatts = 200, FtpStatus = "estimated",
        };
        using var profile = await Post(client, "profile", new SaveProfileRequest(0, true, values));
        Assert.Equal(HttpStatusCode.OK, profile.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Save(client, "trainingMilestones", false)).StatusCode);
        var saved = await client.GetFromJsonAsync<JsonElement>("/api/v1/account/profile");
        Assert.Equal(1, saved.GetProperty("revision").GetInt32());
    }

    [Fact]
    public async Task Deleting_account_removes_email_preference_rows()
    {
        using var factory = database.CreateFactory();
        using var client = factory.CreateClient();
        var email = NewEmail();
        await Register(client, email);
        Assert.Equal(HttpStatusCode.OK, (await Save(client, "trainingMilestones", false)).StatusCode);
        using var scope = factory.Services.CreateScope();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>();
        var user = await users.FindByEmailAsync(email);
        Assert.NotNull(user);
        Assert.True((await users.DeleteAsync(user!)).Succeeded);
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        Assert.Empty(await db.EmailPreferences.Where(preference => preference.UserId == user!.Id).ToListAsync());
    }

    private static string NewEmail() => $"{Guid.NewGuid():N}@example.invalid";

    private static async Task Register(HttpClient client, string? email = null)
    {
        var address = email ?? NewEmail();
        var credentials = new { email = address, password = Password, confirmPassword = Password };
        using var registration = await Post(client, "register", credentials);
        using var session = await TestConfirmationMail.CompleteRegistrationAsync(
            client, "register", credentials, registration);
        Assert.Equal(HttpStatusCode.OK, session.StatusCode);
    }

    private static async Task<HttpResponseMessage> Save(HttpClient client, string category, bool enabled,
        string? ownerOverride = null)
    {
        var (ownerId, token) = await Identity(client);
        using var request = new HttpRequestMessage(HttpMethod.Post, Path)
        {
            Content = JsonContent.Create(new { category, enabled }),
        };
        request.Headers.Add("X-CSRF-TOKEN", token);
        request.Headers.Add("X-CoreGrind-Owner", ownerOverride ?? ownerId);
        return await client.SendAsync(request);
    }

    private static async Task<(string OwnerId, string Token)> Identity(HttpClient client)
    {
        var session = await client.GetFromJsonAsync<JsonElement>("/api/v1/account/session");
        var csrf = await client.GetFromJsonAsync<JsonElement>("/api/v1/account/csrf");
        return (session.GetProperty("id").GetString()!, csrf.GetProperty("token").GetString()!);
    }

    private static async Task<HttpResponseMessage> Post(HttpClient client, string path, object body)
    {
        var csrf = await client.GetFromJsonAsync<JsonElement>("/api/v1/account/csrf");
        using var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/account/{path}")
        {
            Content = JsonContent.Create(body),
        };
        request.Headers.Add("X-CSRF-TOKEN", csrf.GetProperty("token").GetString());
        if (path == "profile")
        {
            var session = await client.GetFromJsonAsync<JsonElement>("/api/v1/account/session");
            request.Headers.Add("X-CoreGrind-Owner", session.GetProperty("id").GetString());
        }
        return await client.SendAsync(request);
    }
}
