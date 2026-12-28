using System.Net;
using System.Net.Http.Json;
using CoreGrind.Api.Accounts;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class InvitationTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string Password = "A long test passphrase 42";
    private const string AccountPath = "/api/v1/account/";

    [Fact]
    public async Task Initial_admin_policy_and_tickets_are_enforced_across_hosts()
    {
        using var firstHost = database.CreateFactory(registration: false);
        using var secondHost = database.CreateFactory(registration: false);
        using var first = firstHost.CreateClient();
        using var second = secondHost.CreateClient();
        Assert.False((await first.GetFromJsonAsync<Options>(AccountPath + "options"))!.InvitationRequired);
        using var rejectedFirst = await Post(first, "register", NewRegistration() with { ConfirmPassword = "mismatch" });
        Assert.Equal(HttpStatusCode.BadRequest, rejectedFirst.StatusCode);

        var firstRequest = NewRegistration();
        var secondRequest = NewRegistration();
        var bootstrap = await Task.WhenAll(Post(first, "register", firstRequest), Post(second, "register", secondRequest));
        using var created = Assert.Single(bootstrap, r => r.StatusCode == HttpStatusCode.OK);
        using var denied = Assert.Single(bootstrap, r => r.StatusCode == HttpStatusCode.Forbidden);
        var admin = created == bootstrap[0] ? first : second;
        var join = created == bootstrap[0] ? second : first;
        var adminRegistration = created == bootstrap[0] ? firstRequest : secondRequest;
        var adminSession = (await created.Content.ReadFromJsonAsync<SessionResponse>())!;
        Assert.True(adminSession.IsAdmin);
        Assert.True((await admin.GetFromJsonAsync<SessionResponse>(AccountPath + "session"))!.IsAdmin);
        Assert.True((await join.GetFromJsonAsync<Options>(AccountPath + "options"))!.InvitationRequired);
        using var unauthorized = await join.GetAsync(AccountPath + "invitations");
        Assert.Equal(HttpStatusCode.Unauthorized, unauthorized.StatusCode);
        using var missingCsrf = await admin.PostAsJsonAsync(AccountPath + "invitations/open-registration", new { openRegistration = true });
        Assert.Equal(HttpStatusCode.BadRequest, missingCsrf.StatusCode);

        var code = await Generate(admin);
        var revokedCode = await Generate(admin);
        Assert.NotEqual(code, revokedCode);
        var issued = (await admin.GetFromJsonAsync<InvitationList>(AccountPath + "invitations"))!;
        Assert.False(issued.OpenRegistration);
        Assert.All(issued.Tickets, entry => Assert.Equal("Unused", entry.Status));
        using var scope = firstHost.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var grants = scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>();
        var adminUser = (await grants.FindByIdAsync(adminSession.Id))!;
        Assert.True(await grants.IsInRoleAsync(adminUser, "User"));
        Assert.True(await grants.IsInRoleAsync(adminUser, "Admin"));
        Assert.False(await db.InvitationTickets.AnyAsync(t => t.Digest == code || t.Digest == revokedCode));
        var revokedTicket = await db.InvitationTickets.SingleAsync(t =>
            t.Digest == Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
                System.Text.Encoding.UTF8.GetBytes(revokedCode))));

        using var checkedCode = await Post(join, "invitation-check", new { code });
        Assert.Equal(HttpStatusCode.NoContent, checkedCode.StatusCode);
        using var checkedAgain = await Post(join, "invitation-check", new { code });
        Assert.Equal(HttpStatusCode.NoContent, checkedAgain.StatusCode);
        using var duplicate = await Post(join, "register", adminRegistration with { InvitationCode = code });
        Assert.Equal(HttpStatusCode.BadRequest, duplicate.StatusCode);
        using var invalidForm = await Post(join, "register", NewRegistration(code) with { ConfirmPassword = "mismatch" });
        Assert.Equal(HttpStatusCode.BadRequest, invalidForm.StatusCode);

        using var competitor = secondHost.CreateClient();
        var redemption = await Task.WhenAll(Post(join, "register", NewRegistration(code)),
            Post(competitor, "register", NewRegistration(code)));
        using var redeemed = Assert.Single(redemption, r => r.StatusCode == HttpStatusCode.OK);
        using var alreadyUsed = Assert.Single(redemption, r => r.StatusCode == HttpStatusCode.Forbidden);
        var member = redeemed == redemption[0] ? join : competitor;
        var memberSession = (await redeemed.Content.ReadFromJsonAsync<SessionResponse>())!;
        Assert.False(memberSession.IsAdmin);
        var memberUser = (await grants.FindByIdAsync(memberSession.Id))!;
        Assert.Equal(new[] { "User" }, await grants.GetRolesAsync(memberUser));
        Assert.Equal(2, await db.Users.CountAsync());

        using var forbiddenList = await member.GetAsync(AccountPath + "invitations");
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenList.StatusCode);
        using var forbiddenGenerate = await Post(member, "invitations", new { });
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenGenerate.StatusCode);
        using var forbiddenSetting = await Post(member, "invitations/open-registration", new { openRegistration = true });
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenSetting.StatusCode);
        var revokePath = $"invitations/{revokedTicket.Id}/revoke";
        using var forbiddenRevoke = await Post(member, revokePath, new { });
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenRevoke.StatusCode);
        using var revoked = await Post(admin, revokePath, new { });
        Assert.Equal(HttpStatusCode.NoContent, revoked.StatusCode);
        using var fresh = secondHost.CreateClient();
        using var revokedCheck = await Post(fresh, "invitation-check", new { code = revokedCode });
        Assert.Equal(HttpStatusCode.Forbidden, revokedCheck.StatusCode);
        using var revokedRegistration = await Post(fresh, "register", NewRegistration(revokedCode));
        Assert.Equal(HttpStatusCode.Forbidden, revokedRegistration.StatusCode);
        using var usedCheck = await Post(fresh, "invitation-check", new { code });
        Assert.Equal(HttpStatusCode.Forbidden, usedCheck.StatusCode);

        var tickets = (await admin.GetFromJsonAsync<InvitationList>(AccountPath + "invitations"))!.Tickets;
        Assert.Equal("Revoked", Assert.Single(tickets, t => t.Id == revokedTicket.Id).Status);
        var used = Assert.Single(tickets, t => t.Status == "Used");
        Assert.Equal(memberSession.Email, used.RedeemedByUsername);
        Assert.True(used.RedeemedAtUtc >= used.CreatedAtUtc);

        var otherSetting = new SystemSetting { Key = "test.otherSetting", ValueJson = """{"enabled": false}""" };
        db.SystemSettings.Add(otherSetting);
        await db.SaveChangesAsync();

        using var opened = await Post(admin, "invitations/open-registration", new { openRegistration = true });
        Assert.Equal(HttpStatusCode.NoContent, opened.StatusCode);
        Assert.False((await fresh.GetFromJsonAsync<Options>(AccountPath + "options"))!.InvitationRequired);
        Assert.Equal(otherSetting.ValueJson, await db.SystemSettings.Where(s => s.Key == otherSetting.Key)
            .Select(s => s.ValueJson).SingleAsync());
        Assert.True((await grants.RemoveFromRoleAsync(adminUser, "Admin")).Succeeded);
        using var ordinary = await Post(fresh, "register", NewRegistration());
        ordinary.EnsureSuccessStatusCode();
        var ordinarySession = (await ordinary.Content.ReadFromJsonAsync<SessionResponse>())!;
        Assert.False(ordinarySession.IsAdmin);
        Assert.Equal(new[] { "User" }, await grants.GetRolesAsync((await grants.FindByIdAsync(ordinarySession.Id))!));
        Assert.Empty(await grants.GetUsersInRoleAsync("Admin"));
    }

    private static RegistrationRequest NewRegistration(string? code = null) =>
        new($"{Guid.NewGuid():N}@example.invalid", Password, Password, code);

    private static async Task<string> Generate(HttpClient admin)
    {
        using var response = await Post(admin, "invitations", new { });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<TicketCode>())!.Code;
    }

    private static async Task<HttpResponseMessage> Post(HttpClient client, string path, object body)
    {
        var csrf = (await client.GetFromJsonAsync<Csrf>(AccountPath + "csrf"))!;
        using var request = new HttpRequestMessage(HttpMethod.Post, AccountPath + path) { Content = JsonContent.Create(body) };
        request.Headers.Add("X-CSRF-TOKEN", csrf.Token);
        var response = await client.SendAsync(request);
        return await TestConfirmationMail.CompleteRegistrationAsync(client, path, body, response);
    }

    private sealed record Csrf(string Token);
    private sealed record Options(bool InvitationRequired);
    private sealed record TicketCode(string Code);
    private sealed record InvitationList(bool OpenRegistration, Ticket[] Tickets);
    private sealed record Ticket(Guid Id, string Status, DateTimeOffset CreatedAtUtc,
        string? RedeemedByUsername, DateTimeOffset? RedeemedAtUtc);
}
