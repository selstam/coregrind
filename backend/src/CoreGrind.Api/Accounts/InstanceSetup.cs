using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using CoreGrind.Api.InstanceReporting;
using CoreGrind.Api.Plans;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using CoreGrind.Infrastructure.Security;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

internal enum PublicRegistration { SetupRequired, Standard, FixtureFirstAccount }

internal class SetupState(AccountDbContext db)
{
    public const string CompletedKey = "instance.setupCompleted";
    protected AccountDbContext Database { get; } = db;

    public virtual async Task<bool> IsRequiredAsync(CancellationToken cancellation) =>
        !await IsCompletedAsync(cancellation) && !await Database.Users.AnyAsync(cancellation);

    public virtual async Task<PublicRegistration> RegistrationAsync(CancellationToken cancellation) =>
        await IsRequiredAsync(cancellation) ? PublicRegistration.SetupRequired : PublicRegistration.Standard;

    public Task<bool> IsCompletedAsync(CancellationToken cancellation) =>
        Database.SystemSettings.AnyAsync(setting => setting.Key == CompletedKey, cancellation);

    public static Task RecognizeExistingInstanceAsync(AccountDbContext db, CancellationToken cancellation) =>
        db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO system_settings (key, value)
            SELECT {CompletedKey}, 'true'::jsonb WHERE EXISTS (SELECT 1 FROM "AspNetUsers")
            ON CONFLICT (key) DO NOTHING
            """, cancellation);
}

internal sealed class SetupToken(string? value)
{
    public const string VariableName = "COREGRIND_SETUP_TOKEN";
    public string? Value { get; } = value?.Trim();
}

internal sealed class InstanceSetup(AccountDbContext db, SetupState state, SetupToken setupToken,
    SmtpConfiguration smtpConfiguration, SmtpEmailSender smtp, PublicSiteOrigin site, HubSource hub,
    IDataProtectionProvider protection, InstanceEncryption encryption)
{
    private const string ConfigurationMessage =
        "Set valid COREGRIND_SETUP_TOKEN and COREGRIND_ENCRYPTION_KEY backend environment variables before starting setup.";
    private string? Token => setupToken.Value;
    private bool HasToken => Token is { Length: >= 32 and <= 256 };
    private ITimeLimitedDataProtector TestProof =>
        protection.CreateProtector("CoreGrind.InstanceSetup.SmtpTest.v1").ToTimeLimitedDataProtector();

    public static void Map(RouteGroupBuilder accounts)
    {
        var setup = accounts.MapGroup("/setup").AllowAnonymous();
        setup.MapGet("", (InstanceSetup wizard, CancellationToken cancellation) => wizard.StatusAsync(cancellation));
        setup.MapPost("/unlock", (SetupUnlock request, InstanceSetup wizard, CancellationToken cancellation) =>
            wizard.UnlockAsync(request.Token, cancellation)).RequireRateLimiting("account-credentials");
        setup.MapPost("/test-email", (SetupTestEmail request, InstanceSetup wizard, CancellationToken cancellation) =>
            wizard.TestEmailAsync(request, cancellation)).RequireRateLimiting("setup-email-test");
        setup.MapPost("/finish", (SetupFinish request, InstanceSetup wizard, Invitations invitations,
            UserManager<AccountUser> users, RoleManager<IdentityRole> roles, AccountLinkMailer mailer,
            CancellationToken cancellation) => wizard.FinishAsync(request, invitations, users, roles, mailer, cancellation))
            .RequireRateLimiting("account-credentials");
    }

    private async Task<IResult> StatusAsync(CancellationToken cancellation)
    {
        if (!await state.IsRequiredAsync(cancellation)) return Results.Ok(new { state = "complete" });
        var encryptionKeyConfigured = encryption.IsConfigured;
        return Results.Ok(new
        {
            state = HasToken && encryptionKeyConfigured ? "locked" : "configurationRequired",
            setupTokenConfigured = HasToken,
            encryptionKeyConfigured,
        });
    }

    private async Task<IResult> UnlockAsync(string? token, CancellationToken cancellation) =>
        await AuthorizeAsync(token, cancellation) ?? Results.Ok(new
        {
            publicUrl = site.Address?.GetLeftPart(UriPartial.Authority),
            hubUrl = hub.BaseAddress.AbsoluteUri,
            smtpEnvironmentManaged = smtpConfiguration.EnvironmentManaged,
        });

    private async Task<IResult?> AuthorizeAsync(string? token, CancellationToken cancellation)
    {
        if (!await state.IsRequiredAsync(cancellation)) return Closed();
        var expected = Token;
        if (!HasToken || expected is null || !encryption.IsConfigured)
            return Results.Problem(statusCode: 503, title: ConfigurationMessage);
        if (token is not { Length: >= 32 and <= 256 } ||
            !CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(expected)),
                SHA256.HashData(Encoding.UTF8.GetBytes(token))))
            return Results.Problem(statusCode: 403, title: "The setup token is incorrect.");
        return null;
    }

    private async Task<IResult> TestEmailAsync(SetupTestEmail request, CancellationToken cancellation)
    {
        var error = await AuthorizeAsync(request.Token, cancellation);
        if (error is not null) return error;
        if (!AccountEndpoints.ValidEmail(request.Email))
            return Results.Problem(statusCode: 400, title: "Enter a valid test email recipient.");
        var settings = EffectiveSettings(request.Smtp);
        if (ValidateSmtp(settings) is { } smtpError) return smtpError;
        var result = await smtp.SendTestAsync(settings, request.Email!.Trim(), cancellation);
        return result == EmailSendResult.Accepted
            ? Results.Ok(new { proof = TestProof.Protect(Fingerprint(request.Email, settings!), TimeSpan.FromMinutes(30)) })
            : EmailAdministration.TestResult(result);
    }

    private async Task<IResult> FinishAsync(SetupFinish request, Invitations invitations, UserManager<AccountUser> users,
        RoleManager<IdentityRole> roles, AccountLinkMailer mailer, CancellationToken cancellation)
    {
        var error = await AuthorizeAsync(request.Token, cancellation);
        if (error is not null) return error;
        var name = request.InstanceName?.Trim() ?? "";
        if (!InstanceSettings.ValidName(name)) return InstanceSettings.InvalidName();
        if (request.OpenRegistration is null || request.UsageMetrics is null)
            return Results.Problem(statusCode: 400, title: "Choose your registration and usage metrics settings.");
        if (!AccountEndpoints.ValidEmail(request.Email))
            return Results.Problem(statusCode: 400, title: "Enter a valid administrator email address.");
        if (!AccountPasswords.IsValid(request.Password) || !AccountPasswords.Match(request.Password, request.ConfirmPassword))
            return Results.Problem(statusCode: 400, title: "Enter matching passwords between 12 and 128 characters.");
        var settings = EffectiveSettings(request.Smtp);
        if (ValidateSmtp(settings) is { } smtpError) return smtpError;
        var testRecipient = request.TestEmail ?? request.Email!;
        if (!AccountEndpoints.ValidEmail(testRecipient) || !HasTestProof(request.Proof, testRecipient, settings!))
            return Results.Problem(statusCode: 400, title: "Send a new test email using these SMTP settings and the test recipient.");

        await using var transaction = await db.Database.BeginTransactionAsync(cancellation);
        await invitations.LockRegistrationAsync(cancellation);
        if (!await state.IsRequiredAsync(cancellation)) return Closed();

        var email = request.Email!.Trim();
        var user = new AccountUser
        {
            UserName = email, Email = email, EmailConfirmationRequired = true, RegisteredAtUtc = DateTimeOffset.UtcNow,
        };
        if (!await Invitations.EnsureRolesAsync(roles) || !(await users.CreateAsync(user, request.Password!)).Succeeded ||
            !(await users.AddToRolesAsync(user, [Invitations.UserRole, Invitations.AdminRole])).Succeeded)
            return Results.Problem(statusCode: 400, title: "Could not create the administrator. Check the account details and try again.");
        await db.SystemSettings.Where(setting => setting.Key == SystemSetting.OpenRegistrationKey)
            .ExecuteUpdateAsync(setters => setters.SetProperty(setting => setting.ValueJson,
                JsonSerializer.Serialize(request.OpenRegistration.Value)), cancellation);
        await InstanceSettings.SaveAsync(name, db, cancellation);
        db.SystemSettings.AddRange(
            new SystemSetting { Key = HubMetrics.EnabledKey, ValueJson = JsonSerializer.Serialize(request.UsageMetrics.Value) },
            new SystemSetting { Key = SetupState.CompletedKey, ValueJson = "true" });
        if (!smtpConfiguration.EnvironmentManaged) await smtpConfiguration.SaveAsync(settings!, cancellation);
        await db.SaveChangesAsync(cancellation);
        await transaction.CommitAsync(cancellation);
        mailer.TryQueueConfirmation(email);
        return Results.Accepted();
    }

    private SmtpSettings? EffectiveSettings(SmtpSettings? input) =>
        smtpConfiguration.EnvironmentManaged ? smtp.EnvironmentSettings() : input;

    private IResult? ValidateSmtp(SmtpSettings? settings)
    {
        if (site.Address is null)
            return Results.Problem(statusCode: 503, title: "Set COREGRIND_PUBLIC_URL on the server and restart CoreGrind before testing email.");
        return EmailAdministration.ValidateSettings(settings, smtpConfiguration, smtpConfiguration.EnvironmentManaged);
    }

    private bool HasTestProof(string? proof, string email, SmtpSettings settings)
    {
        if (proof is not { Length: > 0 and <= 1024 }) return false;
        try { return TestProof.Unprotect(proof) == Fingerprint(email, settings); }
        catch (Exception exception) when (exception is CryptographicException or FormatException) { return false; }
    }

    private string Fingerprint(string email, SmtpSettings settings) =>
        Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(
            new { email = email.Trim(), settings, token = Token, publicUrl = site.Address })));

    internal static IResult Closed() =>
        Results.Problem(statusCode: 409, title: "Instance setup is already complete.");

    private sealed record SetupUnlock(string? Token);
    private sealed record SetupTestEmail(string? Token, string? Email, SmtpSettings? Smtp);
    private sealed record SetupFinish(string? Token, string? InstanceName, bool? OpenRegistration, bool? UsageMetrics,
        SmtpSettings? Smtp, string? Proof, string? Email, string? Password, string? ConfirmPassword, string? TestEmail);
}
