using System.Text;
using System.Threading.Channels;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace CoreGrind.Api.Accounts;

internal sealed class AccountLinkMailer(
    IServiceScopeFactory scopes, PublicSiteOrigin site, SmtpEmailSender smtp,
    ILogger<AccountLinkMailer> logger) : BackgroundService
{
    private readonly Channel<Request> _queue =
        Channel.CreateBounded<Request>(new BoundedChannelOptions(64) { SingleReader = true });
    private readonly MemoryCache _recent = new(new MemoryCacheOptions { SizeLimit = 2048 });

    public async Task<bool> IsAvailableAsync(CancellationToken cancellation) =>
        site.Address is not null && await smtp.IsConfiguredAsync(cancellation);

    public bool TryQueueReset(string email) => TryQueue(email, confirmation: false);
    public bool TryQueueConfirmation(string email) => TryQueue(email, confirmation: true);

    private bool TryQueue(string email, bool confirmation) =>
        _queue.Writer.TryWrite(new Request(email, confirmation, DateTimeOffset.UtcNow));

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await foreach (var request in _queue.Reader.ReadAllAsync(stoppingToken))
        {
            if (DateTimeOffset.UtcNow - request.QueuedAt > TimeSpan.FromMinutes(2)) continue;
            try { await SendAsync(request, stoppingToken); }
            catch (Exception) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("An account link email could not be processed.");
            }
        }
    }

    private async Task SendAsync(Request request, CancellationToken cancellation)
    {
        await using var scope = scopes.CreateAsyncScope();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<AccountUser>>();
        var user = await users.FindByEmailAsync(request.Email);
        if (user?.Email is not { Length: > 0 } ||
            (request.Confirmation && (!user.EmailConfirmationRequired || user.EmailConfirmed)) ||
            _recent.TryGetValue((user.Id, request.Confirmation), out _))
            return;
        _recent.Set((user.Id, request.Confirmation), true, new MemoryCacheEntryOptions()
            .SetSize(1).SetAbsoluteExpiration(TimeSpan.FromMinutes(1)));
        var result = await SendLinkAsync(user, request.Confirmation, scope.ServiceProvider, cancellation);
        if (result != EmailSendResult.Accepted)
            logger.LogWarning("An account link email was not accepted. Result: {Result}.", result);
    }

    internal async Task<EmailSendResult> SendLinkAsync(AccountUser user, bool confirmation,
        IServiceProvider services, CancellationToken cancellation)
    {
        if (!await IsAvailableAsync(cancellation)) return EmailSendResult.NotConfigured;
        if (user.Email is not { Length: > 0 } recipient) return EmailSendResult.InvalidRecipient;
        var database = services.GetRequiredService<AccountDbContext>();
        var locale = await database.RiderProfiles.AsNoTracking().Where(p => p.UserId == user.Id)
            .Select(p => p.Values.Locale).SingleOrDefaultAsync(cancellation);
        var users = services.GetRequiredService<UserManager<AccountUser>>();
        var identityToken = confirmation
            ? await users.GenerateEmailConfirmationTokenAsync(user)
            : await users.GeneratePasswordResetTokenAsync(user);
        var token = WebEncoders.Base64UrlEncode(Encoding.UTF8.GetBytes(identityToken));
        var fragment = QueryString.Create(new Dictionary<string, string?> { ["account"] = user.Id, ["token"] = token });
        var path = confirmation ? "/confirm-email" : "/reset-password";
        var link = new Uri(site.Address!, path).AbsoluteUri + "#" + fragment.Value![1..];
        var mail = services.GetRequiredService<ITemplatedEmailSender>();
        var template = confirmation ? EmailTemplateKeys.EmailVerification : EmailTemplateKeys.PasswordReset;
        return await mail.SendAsync(template, locale, recipient,
            new Dictionary<string, string> { ["actionUrl"] = link }, cancellation);
    }

    public override void Dispose()
    {
        base.Dispose();
        _recent.Dispose();
    }

    private sealed record Request(string Email, bool Confirmation, DateTimeOffset QueuedAt);
}
