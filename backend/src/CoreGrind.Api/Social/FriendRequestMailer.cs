using System.Threading.Channels;
using CoreGrind.Core.Profiles;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Social;

internal sealed class FriendRequestMailer(
    IServiceScopeFactory scopes,
    PublicSiteOrigin site,
    SmtpEmailSender smtp,
    ILogger<FriendRequestMailer> logger) : BackgroundService
{
    private readonly Channel<Request> _queue = Channel.CreateBounded<Request>(
        new BoundedChannelOptions(64) { SingleReader = true });

    public bool TryQueue(string senderId, string recipientId, Guid requestId)
    {
        if (site.Address is null) return false;
        var queued = _queue.Writer.TryWrite(new Request(senderId, recipientId, requestId, DateTimeOffset.UtcNow));
        if (!queued) logger.LogWarning("The friend request email queue is full.");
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
                logger.LogWarning("A friend request email could not be processed.");
            }
        }
    }

    private async Task SendAsync(Request request, CancellationToken cancellation)
    {
        if (site.Address is null || !await smtp.IsConfiguredAsync(cancellation)) return;
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var recipient = await db.Users.AsNoTracking().Where(user => user.Id == request.RecipientId)
            .Select(user => user.Email).SingleOrDefaultAsync(cancellation);
        var sender = await db.RiderProfiles.AsNoTracking().Where(profile => profile.UserId == request.SenderId)
            .Select(profile => profile.Values).SingleOrDefaultAsync(cancellation);
        var locale = await db.RiderProfiles.AsNoTracking().Where(profile => profile.UserId == request.RecipientId)
            .Select(profile => profile.Values.Locale).SingleOrDefaultAsync(cancellation);
        if (recipient is not { Length: > 0 } || sender is null) return;

        var senderName = string.IsNullOrWhiteSpace(sender.DisplayName)
            ? $"{sender.FirstName} {sender.LastName}".Trim()
            : sender.DisplayName;
        var link = new Uri(site.Address, $"/social/requests/{request.RequestId:D}").AbsoluteUri;
        var mail = scope.ServiceProvider.GetRequiredService<ITemplatedEmailSender>();
        var result = await mail.SendAsync(EmailTemplateKeys.FriendRequest, locale ?? "en", recipient,
            new Dictionary<string, string> { ["senderName"] = senderName, ["actionUrl"] = link }, cancellation);
        if (result != EmailSendResult.Accepted)
            logger.LogWarning("A friend request email was not accepted. Result: {Result}.", result);
    }

    private sealed record Request(string SenderId, string RecipientId, Guid RequestId, DateTimeOffset QueuedAtUtc);
}
