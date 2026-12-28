using System.Security.Cryptography;
using System.Text;

namespace CoreGrind.Infrastructure.Security;

public sealed class InstanceEncryption(string? secret)
{
    public const string EnvironmentVariable = "COREGRIND_ENCRYPTION_KEY";
    private const byte LegacyPayloadVersion = 1;
    private const byte PayloadVersion = 2;
    private const int SaltLength = 16;
    private const int KeyDerivationIterations = 600_000;
    private const int NonceLength = 12;
    private const int TagLength = 16;
    private const int NonceOffset = 1 + SaltLength;

    private readonly object keyLock = new();
    private readonly byte[] cachedSalt = new byte[SaltLength];
    private readonly byte[] cachedKey = new byte[32];
    private bool hasCachedKey;

    public bool IsConfigured => !string.IsNullOrWhiteSpace(secret);

    public string Protect(string value, ReadOnlySpan<byte> context)
    {
        if (!IsConfigured) throw new InvalidOperationException($"{EnvironmentVariable} is missing.");

        Span<byte> key = stackalloc byte[32];
        var input = Encoding.UTF8.GetBytes(value);
        try
        {
            var tagOffset = NonceOffset + NonceLength;
            var ciphertextOffset = tagOffset + TagLength;
            var payload = new byte[ciphertextOffset + input.Length];
            payload[0] = PayloadVersion;
            RandomNumberGenerator.Fill(payload.AsSpan(1, SaltLength + NonceLength));
            DeriveKey(payload.AsSpan(1, SaltLength), key);
            using var aes = new AesGcm(key, TagLength);
            aes.Encrypt(payload.AsSpan(NonceOffset, NonceLength), input, payload.AsSpan(ciphertextOffset),
                payload.AsSpan(tagOffset, TagLength), context);
            return Convert.ToBase64String(payload);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
            CryptographicOperations.ZeroMemory(input);
        }
    }

    public string? Unprotect(string? value, ReadOnlySpan<byte> context)
    {
        if (value is null || !IsConfigured) return null;
        Span<byte> key = stackalloc byte[32];
        try
        {
            var payload = Convert.FromBase64String(value);
            if (payload.Length == 0) return null;
            var nonceOffset = payload[0] switch
            {
                LegacyPayloadVersion => 1,
                PayloadVersion => NonceOffset,
                _ => 0,
            };
            var tagOffset = nonceOffset + NonceLength;
            var ciphertextOffset = tagOffset + TagLength;
            if (nonceOffset == 0 || payload.Length < ciphertextOffset) return null;
            if (payload[0] == LegacyPayloadVersion)
            {
                if (!Convert.TryFromBase64String(secret!, key, out var length) || length != key.Length)
                    return null;
            }
            else
            {
                GetDecryptionKey(payload.AsSpan(1, SaltLength), key);
            }

            var output = new byte[payload.Length - ciphertextOffset];
            try
            {
                using var aes = new AesGcm(key, TagLength);
                aes.Decrypt(payload.AsSpan(nonceOffset, NonceLength), payload.AsSpan(ciphertextOffset),
                    payload.AsSpan(tagOffset, TagLength), output, context);
                return Encoding.UTF8.GetString(output);
            }
            finally { CryptographicOperations.ZeroMemory(output); }
        }
        catch (Exception exception) when (exception is CryptographicException or FormatException)
        {
            return null;
        }
        finally { CryptographicOperations.ZeroMemory(key); }
    }

    private void DeriveKey(ReadOnlySpan<byte> salt, Span<byte> key) =>
        Rfc2898DeriveBytes.Pbkdf2(secret.AsSpan(), salt, key, KeyDerivationIterations, HashAlgorithmName.SHA256);

    // SMTP readiness checks repeatedly read the same stored credential, including before sign-in.
    private void GetDecryptionKey(ReadOnlySpan<byte> salt, Span<byte> key)
    {
        lock (keyLock)
        {
            if (!hasCachedKey || !salt.SequenceEqual(cachedSalt))
            {
                DeriveKey(salt, cachedKey);
                salt.CopyTo(cachedSalt);
                hasCachedKey = true;
            }
            cachedKey.CopyTo(key);
        }
    }
}
