using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Configuration;
using MimeKit;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class PasswordResetTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string AccountPath = "/api/v1/account/";
    private const string OldPassword = "Synthetic old password 42";
    private const string NewPassword = "Synthetic new password 73";

    [Fact]
    public async Task Recovery_sends_the_template_and_the_link_can_reset_only_its_account_once()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var settings = EmailTests.Settings(listener);
        settings["COREGRIND_PUBLIC_URL"] = "https://coregrind.example.invalid";
        using var root = database.CreateFactory();
        using var factory = root.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration(
            (_, config) => config.AddInMemoryCollection(settings)));
        using var rider = factory.CreateClient();
        using var unrelated = factory.CreateClient();
        using var requester = factory.CreateClient();
        using var secondBrowser = factory.CreateClient();
        const string email = "reset-rider@example.invalid";
        var account = await Register(rider, email);
        var other = await Register(unrelated, "unrelated@example.invalid");

        using var noCsrf = await requester.PostAsJsonAsync(AccountPath + "forgot-password", new { email });
        Assert.Equal(HttpStatusCode.BadRequest, noCsrf.StatusCode);
        using var unknown = await EmailTests.Post(requester, "forgot-password", new { email = "unknown@example.invalid" });
        requester.DefaultRequestHeaders.Referrer = new Uri("https://untrusted.example.invalid/login");
        requester.DefaultRequestHeaders.Add("X-Forwarded-Host", "untrusted.example.invalid");
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var receipt = EmailTests.Receive(listener, email, deadline.Token);
        using var known = await EmailTests.Post(requester, "forgot-password", new { email = email.ToUpperInvariant() });
        Assert.Equal(HttpStatusCode.Accepted, unknown.StatusCode);
        Assert.Equal(unknown.StatusCode, known.StatusCode);
        Assert.Equal(await unknown.Content.ReadAsStringAsync(), await known.Content.ReadAsStringAsync());
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes(await receipt));
        using var message = await MimeMessage.LoadAsync(stream, deadline.Token);
        Assert.Equal("Reset your CoreGrind password", message.Subject);
        Assert.IsType<MultipartAlternative>(message.Body);
        Assert.Contains("src=\"https://coregrind.example.invalid/coregrind-app-icon-dark.png\"", message.HtmlBody);
        var link = new Uri(Regex.Match(message.TextBody!, @"https://\S+").Value);
        Assert.Equal("https://coregrind.example.invalid/reset-password", link.GetLeftPart(UriPartial.Path));
        Assert.Empty(link.Query);
        var fragment = QueryHelpers.ParseQuery(link.Fragment[1..]);
        Assert.Equal(account, fragment["account"].ToString());
        var token = fragment["token"].ToString();
        Assert.NotEmpty(token);

        using var crossAccount = await Reset(requester, other, token);
        Assert.Equal(HttpStatusCode.BadRequest, crossAccount.StatusCode);
        using var missingConfirmation = await EmailTests.Post(requester, "reset-password",
            new { account, token, newPassword = NewPassword });
        Assert.Equal(HttpStatusCode.BadRequest, missingConfirmation.StatusCode);
        var attempts = await Task.WhenAll(Reset(requester, account, token), Reset(secondBrowser, account, token));
        using var successful = Assert.Single(attempts, response => response.StatusCode == HttpStatusCode.NoContent);
        using var unsuccessful = Assert.Single(attempts, response => response.StatusCode == HttpStatusCode.BadRequest);

        using var oldSession = await rider.GetAsync(AccountPath + "session");
        Assert.Equal(HttpStatusCode.Unauthorized, oldSession.StatusCode);
        using var otherSession = await unrelated.GetAsync(AccountPath + "session");
        Assert.Equal(HttpStatusCode.OK, otherSession.StatusCode);
        using var previousPassword = await EmailTests.Post(rider, "login", new { email, password = OldPassword });
        Assert.Equal(HttpStatusCode.Unauthorized, previousPassword.StatusCode);
        using var newPassword = await EmailTests.Post(rider, "login", new { email, password = NewPassword });
        Assert.Equal(HttpStatusCode.OK, newPassword.StatusCode);
        using var replay = await Reset(requester, account, token);
        Assert.Equal(HttpStatusCode.BadRequest, replay.StatusCode);
    }

    [Fact]
    public async Task Recovery_needs_a_trusted_public_origin_even_when_smtp_is_configured()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var settings = EmailTests.Settings(listener);
        settings["COREGRIND_PUBLIC_URL"] = "http://insecure.example.invalid";
        using var root = database.CreateFactory();
        using var factory = root.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration(
            (_, config) => config.AddInMemoryCollection(settings)));
        using var client = factory.CreateClient();
        using var unavailable = await EmailTests.Post(client, "forgot-password", new { email = "rider@example.invalid" });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, unavailable.StatusCode);
        Assert.False(listener.Pending());
    }

    private static Task<HttpResponseMessage> Reset(HttpClient client, string account, string token) =>
        EmailTests.Post(client, "reset-password", new
        {
            account, token, newPassword = NewPassword, confirmPassword = NewPassword,
        });

    private static async Task<string> Register(HttpClient client, string email)
    {
        using var created = await EmailTests.Post(client, "register", new
        {
            email, password = OldPassword, confirmPassword = OldPassword,
        });
        created.EnsureSuccessStatusCode();
        return (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
    }
}
