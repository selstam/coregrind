using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Testcontainers.PostgreSql;

namespace CoreGrind.Api.Tests;

[Trait("Category", "Postgres")]
public sealed class EmailTemplateMigrationTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    [Fact]
    public async Task Welcome_template_migration_keeps_an_existing_operator_row()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        using var factory = database.CreateFactory(postgres.GetConnectionString());
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var migrations = db.GetService<IMigrator>();
        await migrations.MigrateAsync("20261227190000_AddFriendRequestEmailTemplate");
        await db.EmailTemplates.Where(template => template.Key == EmailTemplateKeys.Welcome)
            .ExecuteDeleteAsync();
        const string customSubject = "Operator welcome copy";
        db.EmailTemplates.Add(new EmailTemplate
        {
            Key = EmailTemplateKeys.Welcome,
            Locale = "en",
            Subject = customSubject,
            HtmlBody = "<p>Operator content</p>",
            TextBody = "Operator content",
        });
        await db.SaveChangesAsync();

        await migrations.MigrateAsync();

        var preserved = await db.EmailTemplates.SingleAsync(template =>
            template.Key == EmailTemplateKeys.Welcome && template.Locale == "en");
        Assert.Equal(customSubject, preserved.Subject);
        Assert.Equal("<p>Operator content</p>", preserved.HtmlBody);
    }

    [Fact]
    public async Task Friend_request_template_migration_keeps_an_existing_operator_row()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        using var factory = database.CreateFactory(postgres.GetConnectionString());
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var migrations = db.GetService<IMigrator>();
        await migrations.MigrateAsync("20261226203741_CalendarSubscriptions");
        await db.EmailTemplates.Where(template => template.Key == EmailTemplateKeys.FriendRequest)
            .ExecuteDeleteAsync();
        const string customSubject = "Operator friend request copy";
        db.EmailTemplates.Add(new EmailTemplate
        {
            Key = EmailTemplateKeys.FriendRequest,
            Locale = "en",
            Subject = customSubject,
            HtmlBody = "<p>Operator content</p>",
            TextBody = "Operator content",
        });
        await db.SaveChangesAsync();

        await migrations.MigrateAsync();

        var preserved = await db.EmailTemplates.SingleAsync(template =>
            template.Key == EmailTemplateKeys.FriendRequest && template.Locale == "en");
        Assert.Equal(customSubject, preserved.Subject);
        Assert.Equal("<p>Operator content</p>", preserved.HtmlBody);
    }

    [Fact]
    public async Task First_workout_template_survives_rollback_and_is_not_replaced_on_upgrade()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        using var factory = database.CreateFactory(postgres.GetConnectionString());
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var migrations = db.GetService<IMigrator>();
        await migrations.MigrateAsync();
        await db.EmailTemplates.Where(template => template.Key == EmailTemplateKeys.FirstWorkout)
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(template => template.Subject, "Operator first ride")
                .SetProperty(template => template.HtmlBody, "<p>Operator content</p>")
                .SetProperty(template => template.TextBody, "Operator content"));

        await migrations.MigrateAsync("20261227200000_AddWelcomeEmailTemplate");
        Assert.Equal("Operator first ride", await db.EmailTemplates.Where(template =>
            template.Key == EmailTemplateKeys.FirstWorkout).Select(template => template.Subject).SingleAsync());
        Assert.Null(await db.Database.SqlQueryRaw<string?>(
            "SELECT to_regclass('public.first_workout_email_claims')::text AS \"Value\"").SingleAsync());

        await migrations.MigrateAsync();
        var preserved = await db.EmailTemplates.SingleAsync(template => template.Key == EmailTemplateKeys.FirstWorkout);
        Assert.Equal("Operator first ride", preserved.Subject);
        Assert.Equal("<p>Operator content</p>", preserved.HtmlBody);
    }

    [Fact]
    public async Task Matching_design_changes_stock_english_html_and_preserves_operator_edits()
    {
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var migrations = db.GetService<IMigrator>();
        var email = db.EmailTemplates.AsNoTracking().Where(t => t.Locale == "en");
        var verification = email.Where(t => t.Key == EmailTemplateKeys.EmailVerification);
        var invitation = email.Where(t => t.Key == EmailTemplateKeys.AccountInvitation);
        var reset = email.Where(t => t.Key == EmailTemplateKeys.PasswordReset);
        var originalReset = await reset.Select(t => t.HtmlBody).SingleAsync();
        var updatedVerification = await verification.Select(t => t.HtmlBody).SingleAsync();
        Assert.Contains("{{image:coregrind-app-icon-dark.png}}", updatedVerification);
        Assert.Contains("{{image:coregrind-app-icon-dark.png}}", await invitation.Select(t => t.HtmlBody).SingleAsync());

        await migrations.MigrateAsync("20261204143043_UpdatePasswordResetEmailDesign");
        Assert.DoesNotContain("{{image:", await verification.Select(t => t.HtmlBody).SingleAsync());
        Assert.DoesNotContain("{{image:", await invitation.Select(t => t.HtmlBody).SingleAsync());
        await verification.ExecuteUpdateAsync(setters => setters
            .SetProperty(t => t.Subject, "An operator’s custom verification subject")
            .SetProperty(t => t.TextBody, "Local verification copy"));
        const string customInvitation = "<p>A custom English invitation</p>";
        await invitation.ExecuteUpdateAsync(setters => setters.SetProperty(t => t.HtmlBody, customInvitation));
        db.EmailTemplates.Add(new EmailTemplate
        {
            Key = EmailTemplateKeys.EmailVerification, Locale = "sv",
            Subject = "Svensk rubrik", HtmlBody = "<p>Svenskt innehåll</p>", TextBody = "Text",
        });
        await db.SaveChangesAsync();

        await migrations.MigrateAsync();
        var result = await verification.SingleAsync();
        Assert.Equal(updatedVerification, result.HtmlBody);
        Assert.Equal("An operator’s custom verification subject", result.Subject);
        Assert.Equal("Local verification copy", result.TextBody);
        Assert.Equal(customInvitation, await invitation.Select(t => t.HtmlBody).SingleAsync());
        Assert.Equal(originalReset, await reset.Select(t => t.HtmlBody).SingleAsync());
        Assert.Equal("<p>Svenskt innehåll</p>", await db.EmailTemplates
            .Where(t => t.Key == EmailTemplateKeys.EmailVerification && t.Locale == "sv")
            .Select(t => t.HtmlBody).SingleAsync());
    }

    [Fact]
    public async Task Reset_design_upgrade_and_rollback_only_change_the_english_html()
    {
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var migrations = db.GetService<IMigrator>();
        var english = db.EmailTemplates.AsNoTracking()
            .Where(t => t.Key == EmailTemplateKeys.PasswordReset && t.Locale == "en");
        var updated = await english.SingleAsync();
        Assert.Contains("{{image:coregrind-app-icon-dark.png}}", updated.HtmlBody);

        await english.ExecuteUpdateAsync(setters => setters
            .SetProperty(t => t.Subject, "An operator’s custom subject")
            .SetProperty(t => t.TextBody, "Local operator copy"));
        db.EmailTemplates.Add(new EmailTemplate
        {
            Key = EmailTemplateKeys.PasswordReset, Locale = "sv",
            Subject = "Svensk rubrik", HtmlBody = "<p>Svenskt innehåll</p>", TextBody = "Text",
        });
        await db.SaveChangesAsync();

        await migrations.MigrateAsync("20261204140244_MoveRegistrationPolicyToSystemSettings");
        var rolledBack = await english.SingleAsync();
        Assert.Contains("We received a request", rolledBack.HtmlBody);
        Assert.DoesNotContain("{{image:", rolledBack.HtmlBody);
        await migrations.MigrateAsync();
        var upgraded = await english.SingleAsync();
        Assert.Equal(updated.HtmlBody, upgraded.HtmlBody);
        Assert.Equal("An operator’s custom subject", upgraded.Subject);
        Assert.Equal("Local operator copy", upgraded.TextBody);
        Assert.Equal("<p>Svenskt innehåll</p>", await db.EmailTemplates
            .Where(t => t.Key == EmailTemplateKeys.PasswordReset && t.Locale == "sv")
            .Select(t => t.HtmlBody).SingleAsync());
    }
}
