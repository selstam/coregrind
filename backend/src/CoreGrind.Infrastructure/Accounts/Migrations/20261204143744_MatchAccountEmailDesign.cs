using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace CoreGrind.Infrastructure.Accounts.Migrations;

[DbContext(typeof(AccountDbContext))]
[Migration("20261204143744_MatchAccountEmailDesign")]
public sealed class MatchAccountEmailDesign : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => Apply(migrationBuilder, upgrade: true);

    protected override void Down(MigrationBuilder migrationBuilder) => Apply(migrationBuilder, upgrade: false);

    private static void Apply(MigrationBuilder migration, bool upgrade)
    {
        Update(migration, upgrade, "email-verification",
            "Verify your email address",
            "Confirm this email address for your {{appName}} account.",
            "Verify email address",
            "Open the verification page",
            "If you didn’t create a {{appName}} account, you can ignore this email.");
        Update(migration, upgrade, "account-invitation",
            "You’re invited to join",
            "You’ve been invited to create an account on a {{appName}} server.",
            "Accept invitation",
            "Open the invitation page",
            "If you weren’t expecting this invitation, you can ignore it.");
    }

    private static void Update(MigrationBuilder migration, bool upgrade, string key, string title,
        string intro, string action, string fallback, string footer)
    {
        var oldHtml = UpdatePasswordResetEmailDesign.PreviousHtml
            .Replace("Reset your password", title, StringComparison.Ordinal)
            .Replace("We received a request to reset the password for your {{appName}} account.", intro, StringComparison.Ordinal)
            .Replace("Reset password", action, StringComparison.Ordinal)
            .Replace("If you didn’t request a reset, you can ignore this email.", footer, StringComparison.Ordinal);
        var newHtml = UpdatePasswordResetEmailDesign.UpdatedHtml
            .Replace("Reset your password", title, StringComparison.Ordinal)
            .Replace("Choose a new password for your {{appName}} account.", intro, StringComparison.Ordinal)
            .Replace("Use the button below to choose a new password for your {{appName}} account.", intro, StringComparison.Ordinal)
            .Replace("Reset password", action, StringComparison.Ordinal)
            .Replace("Open the reset page", fallback, StringComparison.Ordinal)
            .Replace("If you didn’t request a password reset, you can ignore this email.", footer, StringComparison.Ordinal);

        var expected = (upgrade ? oldHtml : newHtml).ReplaceLineEndings("\n");
        var replacement = (upgrade ? newHtml : oldHtml).ReplaceLineEndings("\n");
        // The layout belongs to database operators once they customize it.
        migration.Sql($"""
            UPDATE email_templates
            SET html_body = $coregrind_template${replacement}$coregrind_template$
            WHERE template_key = '{key}' AND locale = 'en'
              AND replace(html_body, chr(13), '') = $coregrind_template${expected}$coregrind_template$;
            """);
    }
}
