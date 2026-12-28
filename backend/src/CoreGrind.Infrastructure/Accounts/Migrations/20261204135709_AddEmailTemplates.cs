using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddEmailTemplates : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "email_templates",
                columns: table => new
                {
                    template_key = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    locale = table.Column<string>(type: "character varying(35)", maxLength: 35, nullable: false),
                    subject = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    html_body = table.Column<string>(type: "text", nullable: false),
                    text_body = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_email_templates", x => new { x.template_key, x.locale });
                    table.CheckConstraint("ck_email_templates_locale", "locale ~ '^[a-z]{2,8}(-[a-z0-9]{1,8})*$'");
                });

            InsertTemplate(migrationBuilder, "password-reset",
                "Reset your {{appName}} password",
                "Reset your password",
                "We received a request to reset the password for your {{appName}} account.",
                "Reset password",
                "If you didn’t request a reset, you can ignore this email.");
            InsertTemplate(migrationBuilder, "email-verification",
                "Verify your email for {{appName}}",
                "Verify your email address",
                "Confirm this email address for your {{appName}} account.",
                "Verify email address",
                "If you didn’t create a {{appName}} account, you can ignore this email.");
            InsertTemplate(migrationBuilder, "account-invitation",
                "You’re invited to {{appName}}",
                "You’re invited to join",
                "You’ve been invited to create an account on a {{appName}} server.",
                "Accept invitation",
                "If you weren’t expecting this invitation, you can ignore it.");
        }

        private static void InsertTemplate(MigrationBuilder migration, string key,
            string subject, string title, string intro, string action, string footer)
        {
            var html = $$$"""
                <!doctype html>
                <html lang="en">
                <head>
                  <meta charset="utf-8">
                  <meta name="viewport" content="width=device-width, initial-scale=1">
                  <title>{{{title}}}</title>
                </head>
                <body style="margin:0;padding:0;background-color:#f3f5f6;font-family:Arial,sans-serif;color:#202427;">
                  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f3f5f6">
                    <tr><td align="center" style="padding:24px 12px;">
                      <!--[if mso]><table role="presentation" width="560"><tr><td><![endif]-->
                      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;">
                        <tr><td bgcolor="#151719" style="padding:24px 28px;color:#d5fa39;font-size:26px;font-weight:bold;">
                          {{appName}}
                        </td></tr>
                        <tr><td bgcolor="#ffffff" style="padding:28px;color:#202427;font-size:16px;line-height:1.55;">
                          <h1 style="margin:0 0 16px;font-size:25px;line-height:1.25;">{{{title}}}</h1>
                          <p style="margin:0 0 24px;">{{{intro}}}</p>
                          <table role="presentation" cellspacing="0" cellpadding="0">
                            <tr><td bgcolor="#d5fa39" style="border-radius:6px;padding:12px 20px;">
                              <a href="{{actionUrl}}" style="display:inline-block;color:#151719;font-weight:bold;text-decoration:underline;">{{{action}}}</a>
                            </td></tr>
                          </table>
                          <p style="margin:24px 0 0;color:#46525b;font-size:14px;">
                            If the button doesn’t work, copy this link into your browser:<br>
                            <a href="{{actionUrl}}" style="color:#0369a1;word-break:break-all;">{{actionUrl}}</a>
                          </p>
                          <p style="margin:18px 0 0;color:#46525b;font-size:14px;">{{{footer}}}</p>
                        </td></tr>
                        <tr><td style="padding:16px 28px;color:#46525b;font-size:13px;">
                          {{appName}} · Earn every watt.
                        </td></tr>
                      </table>
                      <!--[if mso]></td></tr></table><![endif]-->
                    </td></tr>
                  </table>
                </body>
                </html>
                """;
            var text = $$$"""
                {{appName}}

                {{{title}}}

                {{{intro}}}

                {{{action}}}: {{actionUrl}}

                {{{footer}}}

                {{appName}} · Earn every watt.
                """;
            migration.InsertData(
                table: "email_templates",
                columns: new[] { "template_key", "locale", "subject", "html_body", "text_body" },
                values: new object[] { key, "en", subject, html, text });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "email_templates");
        }
    }
}
