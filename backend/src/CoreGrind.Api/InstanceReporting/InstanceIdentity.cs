using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text.Json;
using CoreGrind.Api.Accounts;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.InstanceReporting;

/// <summary>This installation's identity towards CoreGrind Hub. The ID is sent with every Hub request; the secret is
/// sent only with metrics and proves to the Hub that later reports come from the same installation.</summary>
internal sealed record InstanceIdentity(Guid Id, string Secret, DateTimeOffset CreatedAtUtc);

/// <summary>Creates the identity once, on first start, and keeps it in <c>system_settings</c> so it survives
/// container rebuilds together with the database.</summary>
internal sealed class InstanceIdentityProvider(IServiceScopeFactory scopes, AccountAvailability availability, TimeProvider time)
{
    public const string SettingKey = "instance.identity";
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
    private readonly SemaphoreSlim _gate = new(1, 1);
    private InstanceIdentity? _identity;

    /// <summary>The identity, or null when no database is configured.</summary>
    public async ValueTask<InstanceIdentity?> GetAsync(CancellationToken cancellation)
    {
        if (_identity is not null || !availability.Configured) return _identity;
        await _gate.WaitAsync(cancellation);
        try
        {
            if (_identity is null)
            {
                await using var scope = scopes.CreateAsyncScope();
                _identity = await EnsureAsync(scope.ServiceProvider.GetRequiredService<AccountDbContext>(), time, cancellation);
            }
            return _identity;
        }
        finally
        {
            _gate.Release();
        }
    }

    public static async Task<InstanceIdentity> EnsureAsync(AccountDbContext db, TimeProvider time, CancellationToken cancellation)
    {
        var candidate = new InstanceIdentity(Guid.CreateVersion7(), Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32)),
            time.GetUtcNow());
        var json = JsonSerializer.Serialize(candidate, Options);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO system_settings (key, value) VALUES ({SettingKey}, CAST({json} AS jsonb))
            ON CONFLICT (key) DO NOTHING
            """, cancellation);
        var stored = await db.SystemSettings.AsNoTracking().Where(setting => setting.Key == SettingKey)
            .Select(setting => setting.ValueJson).SingleAsync(cancellation);
        var identity = stored is null ? null : JsonSerializer.Deserialize<InstanceIdentity>(stored, Options);
        if (identity is null || identity.Id == Guid.Empty || identity.Secret is not { Length: >= 32 and <= 128 })
            throw new InvalidOperationException($"The stored {SettingKey} setting is invalid.");
        return identity;
    }
}

/// <summary>Adds <c>X-CoreGrind-Instance</c> and <c>User-Agent: CoreGrind/&lt;version&gt;</c> to every Hub request.</summary>
internal sealed class HubInstanceHeaders(InstanceIdentityProvider identities) : DelegatingHandler
{
    public const string InstanceHeader = "X-CoreGrind-Instance";
    public const string SecretHeader = "X-CoreGrind-Instance-Secret";

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        if (await identities.GetAsync(cancellationToken) is { } identity)
        {
            request.Headers.Remove(InstanceHeader);
            request.Headers.Add(InstanceHeader, identity.Id.ToString("D"));
        }
        if (request.Headers.UserAgent.Count == 0)
            request.Headers.UserAgent.TryParseAdd($"CoreGrind/{ApplicationBuild.Version}");
        return await base.SendAsync(request, cancellationToken);
    }
}
