using System.Threading.Channels;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

internal sealed class WelcomeMailer(
    IServiceScopeFactory scopes,
    PublicSiteOrigin site,
    SmtpEmailSender smtp,
    ILogger<WelcomeMailer> logger) : BackgroundService
{
    private readonly Channel<Request> _queue = Channel.CreateBounded<Request>(
        new BoundedChannelOptions(64) { SingleReader = true });

    public bool TryQueue(string userId)
    {
        if (site.Address is null) return false;
        var queued = _queue.Writer.TryWrite(new Request(userId, DateTimeOffset.UtcNow));
        if (!queued) logger.LogWarning("A welcome email was not queued. Result: QueueFull.");
        return queued;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await foreach (var request in _queue.Reader.ReadAllAsync(stoppingToken))
        {
            if (DateTimeOffset.UtcNow - request.QueuedAtUtc > TimeSpan.FromMinutes(2)) continue;
            try { await SendAsync(request, stoppingToken); }
            catch (Exception) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("A welcome email could not be processed. Result: ProcessingFailed.");
            }
        }
    }

    private async Task SendAsync(Request request, CancellationToken cancellation)
    {
        var address = site.Address;
        if (address is null || !await smtp.IsConfiguredAsync(cancellation)) return;
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var account = await db.Users.AsNoTracking().Where(user => user.Id == request.UserId)
            .Select(user => new { user.Email, user.EmailConfirmed }).SingleOrDefaultAsync(cancellation);
        if (account is not { EmailConfirmed: true, Email.Length: > 0 }) return;
        var profile = await db.RiderProfiles.AsNoTracking().Where(item => item.UserId == request.UserId)
            .Select(item => new { item.Values.FirstName, item.Values.Locale }).SingleOrDefaultAsync(cancellation);
        if (profile is null) return;

        var mail = scope.ServiceProvider.GetRequiredService<ITemplatedEmailSender>();
        var result = await mail.SendAsync(EmailTemplateKeys.Welcome, profile.Locale ?? "en", account.Email,
            new Dictionary<string, string>
            {
                ["firstName"] = profile.FirstName,
                ["coreGrindUrl"] = address.AbsoluteUri,
            }, cancellation);
        if (result != EmailSendResult.Accepted)
            logger.LogWarning("A welcome email was not accepted. Result: {Result}.", result);
    }

    private sealed record Request(string UserId, DateTimeOffset QueuedAtUtc);
}
