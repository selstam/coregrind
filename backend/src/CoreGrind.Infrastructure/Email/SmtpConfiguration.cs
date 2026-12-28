using System.Text.Json;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Security;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

namespace CoreGrind.Infrastructure.Email;

public sealed record SmtpSettings(string? Host, int Port, string? Security, bool Authenticate,
    string? Username, string? Password, string? MailFrom, int TimeoutMilliseconds = 30000);

public sealed record SmtpStatus(bool Configured, bool EnvironmentManaged, bool EncryptionKeyConfigured,
    bool PasswordStored, SmtpSettings? Settings, string? Error);

public sealed class SmtpConfiguration(IConfiguration configuration, AccountDbContext db, InstanceEncryption encryption)
{
    private const string SettingKey = "email.smtp";
    public bool EnvironmentManaged => !string.IsNullOrWhiteSpace(configuration["COREGRIND_SMTP_HOST"]);
    public bool EncryptionKeyConfigured => encryption.IsConfigured;

    public async Task<SmtpSettings?> ReadAsync(CancellationToken cancellation)
    {
        var stored = await ReadStoredAsync(cancellation);
        if (stored is null) return null;
        var password = encryption.Unprotect(stored.Password, CredentialContext(stored));
        return stored.Authenticate && string.IsNullOrEmpty(password) ? null : stored with { Password = password };
    }

    public async Task<SmtpStatus> StatusAsync(bool environmentConfigured, CancellationToken cancellation)
    {
        if (EnvironmentManaged)
            return new(environmentConfigured, true, EncryptionKeyConfigured, false, null,
                environmentConfigured ? null : "The server's SMTP environment settings are invalid.");
        var stored = await ReadStoredAsync(cancellation);
        var configured = stored is not null && SmtpEmailSender.IsValid(
            stored with { Password = encryption.Unprotect(stored.Password, CredentialContext(stored)) });
        return new(configured, false, EncryptionKeyConfigured, stored?.Password is not null,
            stored is null ? null : stored with { Password = null },
            stored is not null && !configured ? "CoreGrind cannot read the saved SMTP credentials. Restore the original encryption key or replace the password." : null);
    }

    public async Task<SmtpSettings> WithSavedPasswordAsync(SmtpSettings settings, CancellationToken cancellation)
    {
        if (!settings.Authenticate || !string.IsNullOrEmpty(settings.Password)) return settings;
        var existing = await ReadAsync(cancellation);
        return existing is not null && string.Equals(existing.Host?.Trim(), settings.Host?.Trim(), StringComparison.OrdinalIgnoreCase) &&
            existing.Port == settings.Port && existing.Security == settings.Security && existing.Username == settings.Username
            ? settings with { Password = existing.Password } : settings;
    }

    public async Task SaveAsync(SmtpSettings settings, CancellationToken cancellation)
    {
        var json = JsonSerializer.Serialize(settings with
        {
            Password = settings.Authenticate ? encryption.Protect(settings.Password!, CredentialContext(settings)) : null,
        });
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO system_settings (key, value) VALUES ({SettingKey}, CAST({json} AS jsonb))
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
            """, cancellation);
    }

    private async Task<SmtpSettings?> ReadStoredAsync(CancellationToken cancellation)
    {
        var json = await db.SystemSettings.Where(setting => setting.Key == SettingKey)
            .Select(setting => setting.ValueJson).SingleOrDefaultAsync(cancellation);
        return json is null ? null : JsonSerializer.Deserialize<SmtpSettings>(json);
    }

    private static byte[] CredentialContext(SmtpSettings settings) => JsonSerializer.SerializeToUtf8Bytes(
        new { purpose = "CoreGrind SMTP password", settings.Host, settings.Port, settings.Security, settings.Username });
}
