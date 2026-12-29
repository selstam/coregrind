using System.Security.Cryptography.X509Certificates;
using System.Security.Claims;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using System.Threading.RateLimiting;
using CoreGrind.Api.Social;

namespace CoreGrind.Api.Accounts;

public sealed record AccountAvailability(bool Configured, bool RegistrationEnabled);

public static class AccountConfiguration
{
    public static void AddAccounts(this WebApplicationBuilder builder)
    {
        var connection = builder.Configuration.GetConnectionString("Postgres");
        var configured = !string.IsNullOrWhiteSpace(connection);
        builder.Services.AddSingleton(new AccountAvailability(configured,
            builder.Configuration.GetValue("Accounts:RegistrationEnabled", true)));
        builder.Services.AddDbContext<AccountDbContext>(options =>
            options.UseNpgsql(connection ?? "Host=localhost;Database=coregrind;Username=coregrind"));
        builder.Services.AddAuthorization();
        builder.Services.AddIdentity<AccountUser, IdentityRole>(options =>
        {
            options.User.RequireUniqueEmail = true;
            options.Password.RequiredLength = 12;
            options.Password.RequireDigit = false;
            options.Password.RequireLowercase = false;
            options.Password.RequireUppercase = false;
            options.Password.RequireNonAlphanumeric = false;
            options.Tokens.PasswordResetTokenProvider = RecoveryTokens.ProviderName;
            options.SignIn.RequireConfirmedAccount = true;
            // Identity lockout now covers wrong current passwords in password changes. Sign-in uses SignInLockout.
            options.Lockout.MaxFailedAccessAttempts = 5;
            options.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
        }).AddEntityFrameworkStores<AccountDbContext>().AddDefaultTokenProviders()
            .AddTokenProvider<RecoveryTokens>(RecoveryTokens.ProviderName);
        builder.Services.AddScoped<PasswordRecovery>();
        builder.Services.AddScoped<IUserConfirmation<AccountUser>, RegistrationConfirmation>();
        builder.Services.AddSingleton<AccountLinkMailer>();
        builder.Services.AddHostedService(services => services.GetRequiredService<AccountLinkMailer>());
        builder.Services.AddSingleton<FriendRequestMailer>();
        builder.Services.AddHostedService(services => services.GetRequiredService<FriendRequestMailer>());
        builder.Services.AddSingleton<WelcomeMailer>();
        builder.Services.AddHostedService(services => services.GetRequiredService<WelcomeMailer>());
        builder.Services.AddSingleton<FirstWorkoutMailer>();
        builder.Services.AddHostedService(services => services.GetRequiredService<FirstWorkoutMailer>());
        builder.Services.AddScoped<ConnectionDiagnostics>();
        builder.Services.AddScoped<AccountActivity>();
        builder.Services.AddScoped<SignInLockout>();
        builder.Services.AddScoped<BrowserSessions>();
        builder.Services.AddScoped<Invitations>();
        builder.Services.AddOptions<AccountActivityRetentionOptions>()
            .BindConfiguration("Accounts:ActivityRetention")
            .Validate(policy => policy.IpDays is >= 1 and <= 3650 &&
                policy.HistoryDays >= policy.IpDays && policy.HistoryDays <= 3650,
                "Activity retention must be 1–3650 days, with history at least as long as IP retention.")
            .ValidateOnStart();
        builder.Services.AddSingleton<FirstWorkoutReminderMailer>();
        builder.Services.AddSingleton<InactivityReminderMailer>();
        if (configured)
        {
            builder.Services.AddHostedService<AccountActivityRetention>();
            builder.Services.AddHostedService(services => services.GetRequiredService<FirstWorkoutReminderMailer>());
            builder.Services.AddHostedService(services => services.GetRequiredService<InactivityReminderMailer>());
        }
        var cookieSecurity = builder.Environment.IsProduction()
            ? CookieSecurePolicy.Always : CookieSecurePolicy.SameAsRequest;
        builder.Services.ConfigureApplicationCookie(options =>
        {
            options.Cookie.Name = "CoreGrind.Session";
            options.Cookie.HttpOnly = true;
            options.Cookie.SameSite = SameSiteMode.Lax;
            options.Cookie.SecurePolicy = cookieSecurity;
            options.ExpireTimeSpan = TimeSpan.FromHours(8);
            options.SlidingExpiration = false;
            // Validate the account and browser ticket without extending expiry.
            options.Events.OnValidatePrincipal = async context =>
            {
                if (context.HttpContext.GetEndpoint()?.Metadata.GetMetadata<IAllowAnonymous>() is not null) return;
                var sessions = context.HttpContext.RequestServices.GetRequiredService<BrowserSessions>();
                var cookie = context.Options.CookieManager.GetRequestCookie(context.HttpContext, context.Options.Cookie.Name!);
                if (context.Principal is { } principal && cookie is not null)
                    BrowserSessions.Identify(principal, cookie);
                if (!await sessions.IsValidAsync(context.Principal, context.HttpContext.RequestAborted))
                {
                    context.RejectPrincipal();
                    await context.HttpContext.SignOutAsync(IdentityConstants.ApplicationScheme);
                }
            };
            options.Events.OnRedirectToLogin = context => WriteStatus(context, 401);
            options.Events.OnRedirectToAccessDenied = context => WriteStatus(context, 403);
        });
        builder.Services.AddAntiforgery(options =>
        {
            options.HeaderName = "X-CSRF-TOKEN";
            options.Cookie.Name = "CoreGrind.Antiforgery";
            options.Cookie.HttpOnly = true;
            options.Cookie.SameSite = SameSiteMode.Strict;
            options.Cookie.SecurePolicy = cookieSecurity;
        });
        builder.Services.AddRateLimiter(options =>
        {
            options.OnRejected = async (context, cancellation) =>
                await Results.Problem(statusCode: 429, title: "Too many attempts. Try again in a minute.")
                    .ExecuteAsync(context.HttpContext);
            options.AddPolicy("live-publishing", context => RateLimitPartition.GetFixedWindowLimiter(
                context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "anonymous", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 120, Window = TimeSpan.FromMinutes(1), QueueLimit = 0,
                }));
            options.AddPolicy("account-credentials", context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "unknown", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 20, Window = TimeSpan.FromMinutes(1), QueueLimit = 0,
                }));
            options.AddPolicy("password-recovery", context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "unknown", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 5, Window = TimeSpan.FromMinutes(1), QueueLimit = 0,
                }));
            options.AddPolicy("account-confirmation", context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "unknown", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 20, Window = TimeSpan.FromMinutes(1), QueueLimit = 0,
                }));
            options.AddPolicy("email-test", context => RateLimitPartition.GetFixedWindowLimiter(
                context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "anonymous", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 3, Window = TimeSpan.FromMinutes(1), QueueLimit = 0,
                }));
            options.AddPolicy("setup-email-test", context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "unknown", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 5, Window = TimeSpan.FromMinutes(1), QueueLimit = 0,
                }));
            options.AddPolicy("invitation-email", context => RateLimitPartition.GetFixedWindowLimiter(
                context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "anonymous", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 5, Window = TimeSpan.FromMinutes(1), QueueLimit = 0,
                }));
            options.AddPolicy("admin-password-reset", context => RateLimitPartition.GetFixedWindowLimiter(
                context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "anonymous", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 5, Window = TimeSpan.FromMinutes(1), QueueLimit = 0,
                }));
            options.AddPolicy("connection-diagnostics", context => RateLimitPartition.GetFixedWindowLimiter(
                context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "anonymous", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 20, Window = TimeSpan.FromMinutes(1), QueueLimit = 0,
                }));
            options.AddPolicy("last-active", context => RateLimitPartition.GetFixedWindowLimiter(
                context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "anonymous", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 20, Window = TimeSpan.FromMinutes(1), QueueLimit = 0,
                }));
            options.AddPolicy("friend-search", context => RateLimitPartition.GetFixedWindowLimiter(
                context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "anonymous", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 60, Window = TimeSpan.FromMinutes(1), QueueLimit = 0,
                }));
            options.AddPolicy("friend-requests", context => RateLimitPartition.GetFixedWindowLimiter(
                context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "anonymous", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 20, Window = TimeSpan.FromMinutes(1), QueueLimit = 0,
                }));
            options.AddPolicy("calendar-feed", context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "unknown", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 60, Window = TimeSpan.FromMinutes(1), QueueLimit = 0,
                }));
        });

        var keysPath = builder.Configuration["DataProtection:KeysPath"];
        var certificatePath = builder.Configuration["DataProtection:CertificatePath"];
        if (configured && builder.Environment.IsProduction())
        {
            if (string.IsNullOrWhiteSpace(keysPath))
                throw new InvalidOperationException("Production accounts require persistent Data Protection keys. Configure DataProtection:KeysPath.");

            if (!OperatingSystem.IsWindows() && string.IsNullOrWhiteSpace(certificatePath) &&
                !builder.Configuration.GetValue("DataProtection:AllowUnencryptedKeys", false))
                throw new InvalidOperationException("Production accounts require a Data Protection certificate on non-Windows hosts. Configure DataProtection:CertificatePath or explicitly enable DataProtection:AllowUnencryptedKeys.");
        }

        var protection = builder.Services.AddDataProtection().SetApplicationName("CoreGrind.Accounts.v1");
        if (!string.IsNullOrWhiteSpace(keysPath))
            protection.PersistKeysToFileSystem(Directory.CreateDirectory(keysPath));
        if (!string.IsNullOrWhiteSpace(certificatePath))
            protection.ProtectKeysWithCertificate(X509CertificateLoader.LoadPkcs12FromFile(
                certificatePath, builder.Configuration["DataProtection:CertificatePassword"]));
        else if (OperatingSystem.IsWindows())
            protection.ProtectKeysWithDpapi();
    }

    private static Task WriteStatus(RedirectContext<CookieAuthenticationOptions> context, int status) =>
        Results.Problem(statusCode: status,
            title: status == 401 ? "Sign in to continue." : "Access denied.").ExecuteAsync(context.HttpContext);
}
