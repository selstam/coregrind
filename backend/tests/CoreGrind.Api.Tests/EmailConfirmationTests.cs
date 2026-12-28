using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.AspNetCore.TestHost;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MimeKit;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class EmailConfirmationTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string AccountPath = "/api/v1/account/";
    private const string Email = "confirm-owner@example.invalid";
    private const string Password = "Synthetic confirmation password 43";

    [Fact]
    public async Task Registration_requires_smtp_and_the_emailed_link_before_allowing_sign_in()
    {
        using var root = database.CreateFactory(registration: false);
        using var unavailable = root.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration(
            (_, config) => config.AddInMemoryCollection(new Dictionary<string, string?> { ["COREGRIND_SMTP_HOST"] = "" })));
        using var off = unavailable.CreateClient();
        var offOptions = await off.GetFromJsonAsync<JsonElement>(AccountPath + "options");
        Assert.False(offOptions.GetProperty("registrationAvailable").GetBoolean());
        using var blocked = await Register(off, Email);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, blocked.StatusCode);

        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var settings = EmailTests.Settings(listener);
        settings["COREGRIND_PUBLIC_URL"] = "https://coregrind.example.invalid";
        using var factory = root.WithWebHostBuilder(builder =>
        {
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(settings));
            builder.ConfigureTestServices(services =>
                services.AddScoped<ITemplatedEmailSender>(provider => provider.GetRequiredService<TemplatedEmailSender>()));
        });
        using var client = factory.CreateClient();
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var receipt = EmailTests.Receive(listener, Email, limit.Token);
        using var created = await Register(client, Email);
        Assert.Equal(HttpStatusCode.Accepted, created.StatusCode);
        Assert.False(created.Headers.Contains("Set-Cookie"));
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var pending = await db.Users.AsNoTracking().SingleAsync();
        Assert.True(pending.EmailConfirmationRequired);
        Assert.False(pending.EmailConfirmed);
        Assert.Empty(await db.AccountSignIns.ToListAsync());
        using var denied = await Login(client);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);

        using var stream = new MemoryStream(Encoding.UTF8.GetBytes(await receipt));
        using var message = await MimeMessage.LoadAsync(stream, limit.Token);
        Assert.Equal("Verify your email for CoreGrind", message.Subject);
        Assert.IsType<MultipartAlternative>(message.Body);
        var link = new Uri(Regex.Match(message.TextBody!, @"https://\S+").Value);
        Assert.Equal("https://coregrind.example.invalid/confirm-email", link.GetLeftPart(UriPartial.Path));
        Assert.Empty(link.Query);
        var proof = QueryHelpers.ParseQuery(link.Fragment[1..]);
        var account = proof["account"].ToString();
        var token = proof["token"].ToString();
        Assert.Equal(pending.Id, account);

        using var badProof = await EmailTests.Post(client, "confirm-email", new { account, token = "incorrect" });
        Assert.Equal(HttpStatusCode.BadRequest, badProof.StatusCode);
        using var noCsrf = await client.PostAsJsonAsync(AccountPath + "confirm-email", new { account, token });
        Assert.Equal(HttpStatusCode.BadRequest, noCsrf.StatusCode);
        using var confirmed = await EmailTests.Post(client, "confirm-email", new { account, token });
        Assert.Equal(HttpStatusCode.NoContent, confirmed.StatusCode);
        Assert.False(confirmed.Headers.Contains("Set-Cookie"));
        using var loggedIn = await Login(client);
        Assert.True((await loggedIn.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("isAdmin").GetBoolean());

        using var ticket = await EmailTests.Post(client, "invitations", new { });
        var code = (await ticket.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString();
        using var offCheck = await EmailTests.Post(off, "invitation-check", new { code });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, offCheck.StatusCode);
        using var offRegistration = await Register(off, "invitee@example.invalid", code);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, offRegistration.StatusCode);
        using var onCheck = await EmailTests.Post(client, "invitation-check", new { code });
        Assert.Equal(HttpStatusCode.NoContent, onCheck.StatusCode);
        Assert.Equal(1, await db.Users.CountAsync());

        using var known = await EmailTests.Post(off, "resend-confirmation", new { email = Email });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, known.StatusCode);
        using var resend = await EmailTests.Post(client, "resend-confirmation", new { email = Email });
        using var unknown = await EmailTests.Post(client, "resend-confirmation", new { email = "unknown@example.invalid" });
        Assert.Equal(HttpStatusCode.Accepted, resend.StatusCode);
        Assert.Equal(resend.StatusCode, unknown.StatusCode);
    }

    private static Task<HttpResponseMessage> Register(HttpClient client, string email, string? invitationCode = null) =>
        EmailTests.Post(client, "register", new { email, password = Password, confirmPassword = Password, invitationCode },
            confirmRegistration: false);

    private static Task<HttpResponseMessage> Login(HttpClient client) =>
        EmailTests.Post(client, "login", new { email = Email, password = Password });
}
