using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Configuration;
using MimeKit;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class InvitationEmailTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string AccountPath = "/api/v1/account/";
    private const string Password = "Synthetic invitation email test 13";

    [Fact]
    public async Task Admin_can_retry_delivery_and_the_emailed_ticket_can_be_redeemed_once()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var settings = EmailTests.Settings(listener);
        settings["COREGRIND_PUBLIC_URL"] = "https://coregrind.example.invalid";
        using var root = database.CreateFactory(registration: false);
        using var factory = root.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration(
            (_, config) => config.AddInMemoryCollection(settings)));
        using var admin = factory.CreateClient();
        using var member = factory.CreateClient();
        using var anonymous = factory.CreateClient();
        const string recipient = "invitee@example.invalid";

        using var first = await Register(admin, "invitation-admin@example.invalid");
        first.EnsureSuccessStatusCode();
        using var second = await Register(member, "member@example.invalid", await Generate(admin));
        second.EnsureSuccessStatusCode();
        var code = await Generate(admin);
        var payload = new { code, recipient, origin = "https://untrusted.example.invalid" };
        var before = await admin.GetFromJsonAsync<JsonElement>(AccountPath + "invitations");
        Assert.True(before.GetProperty("emailAvailable").GetBoolean());
        using var unsigned = await EmailTests.Post(anonymous, "invitations/email", payload);
        Assert.Equal(HttpStatusCode.Unauthorized, unsigned.StatusCode);
        using var forbidden = await EmailTests.Post(member, "invitations/email", payload);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        using var missingCsrf = await admin.PostAsJsonAsync(AccountPath + "invitations/email", payload);
        Assert.Equal(HttpStatusCode.BadRequest, missingCsrf.StatusCode);
        Assert.False(listener.Pending());

        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var rejection = RejectConnection(listener, deadline.Token);
        using var failed = await EmailTests.Post(admin, "invitations/email", payload);
        await rejection;
        Assert.Equal(HttpStatusCode.BadGateway, failed.StatusCode);

        var receipt = EmailTests.Receive(listener, recipient, deadline.Token);
        using var sent = await EmailTests.Post(admin, "invitations/email", payload);
        Assert.Equal(HttpStatusCode.NoContent, sent.StatusCode);
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes(await receipt));
        using var message = await MimeMessage.LoadAsync(stream, deadline.Token);
        Assert.Equal("You’re invited to CoreGrind", message.Subject);
        Assert.IsType<MultipartAlternative>(message.Body);
        Assert.Contains("https://coregrind.example.invalid/coregrind-app-icon-dark.png", message.HtmlBody);
        Assert.DoesNotContain("untrusted.example.invalid", message.TextBody);
        var link = new Uri(System.Text.RegularExpressions.Regex.Match(message.TextBody!, @"https://\S+").Value);
        Assert.Equal("https://coregrind.example.invalid/register", link.GetLeftPart(UriPartial.Path));
        Assert.Empty(link.Query);
        var emailedCode = QueryHelpers.ParseQuery(link.Fragment[1..])["invitation"].ToString();
        Assert.Equal(code, emailedCode);
        var after = await admin.GetFromJsonAsync<JsonElement>(AccountPath + "invitations");
        Assert.Equal(before.GetProperty("tickets").GetRawText(), after.GetProperty("tickets").GetRawText());

        using var redeemed = await Register(anonymous, recipient, emailedCode);
        redeemed.EnsureSuccessStatusCode();
        using var used = await EmailTests.Post(admin, "invitations/email", payload);
        Assert.Equal(HttpStatusCode.Conflict, used.StatusCode);
        var revocable = await Generate(admin);
        var tickets = (await admin.GetFromJsonAsync<JsonElement>(AccountPath + "invitations")).GetProperty("tickets");
        var ticket = Assert.Single(tickets.EnumerateArray(), t => t.GetProperty("status").GetString() == "Unused");
        using var revoked = await EmailTests.Post(admin, $"invitations/{ticket.GetProperty("id").GetString()}/revoke", new { });
        revoked.EnsureSuccessStatusCode();
        using var rejected = await EmailTests.Post(admin, "invitations/email", new { code = revocable, recipient });
        Assert.Equal(HttpStatusCode.Conflict, rejected.StatusCode);
        Assert.False(listener.Pending());
    }

    private static async Task RejectConnection(TcpListener listener, CancellationToken cancellation)
    {
        using var peer = await listener.AcceptTcpClientAsync(cancellation);
        await using var stream = peer.GetStream();
        await using var writer = new StreamWriter(stream) { NewLine = "\r\n" };
        await writer.WriteLineAsync("421 Synthetic SMTP refusal");
    }

    private static async Task<string> Generate(HttpClient admin)
    {
        using var response = await EmailTests.Post(admin, "invitations", new { });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString()!;
    }

    private static Task<HttpResponseMessage> Register(HttpClient client, string email, string? invitationCode = null) =>
        EmailTests.Post(client, "register", new { email, password = Password, confirmPassword = Password, invitationCode });
}
