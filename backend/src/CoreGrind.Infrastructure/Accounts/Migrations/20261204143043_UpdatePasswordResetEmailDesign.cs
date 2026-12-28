using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace CoreGrind.Infrastructure.Accounts.Migrations;

[DbContext(typeof(AccountDbContext))]
[Migration("20261204143043_UpdatePasswordResetEmailDesign")]
public sealed class UpdatePasswordResetEmailDesign : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => UpdateHtml(migrationBuilder, UpdatedHtml);

    protected override void Down(MigrationBuilder migrationBuilder) => UpdateHtml(migrationBuilder, PreviousHtml);

    private static void UpdateHtml(MigrationBuilder migrationBuilder, string html) =>
        migrationBuilder.Sql($"""
            UPDATE email_templates
            SET html_body = $coregrind_template${html}$coregrind_template$
            WHERE template_key = 'password-reset' AND locale = 'en';
            """);

    internal const string UpdatedHtml = """
        <!doctype html>
        <html lang="en">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Reset your password</title>
        </head>
        <body style="margin:0;padding:0;background-color:#edf0f2;font-family:Arial,Helvetica,sans-serif;color:#151719;">
          <div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;">
            Choose a new password for your {{appName}} account.
          </div>

          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#edf0f2">
            <tr>
              <td align="center" style="padding:32px 12px;">
                <!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;">
                  <tr>
                    <td bgcolor="#151719" style="padding:16px 28px;border-radius:8px 8px 0 0;">
                      <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                        <tr>
                          <td valign="middle" style="padding-right:10px;">
                            <img src="{{image:coregrind-app-icon-dark.png}}" width="36" height="36" alt="" style="display:block;width:36px;height:36px;border:0;">
                          </td>
                          <td valign="middle" style="font-family:Arial,Helvetica,sans-serif;font-size:26px;line-height:32px;font-weight:bold;color:#d5fa39;">
                            {{appName}}
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>

                  <tr>
                    <td bgcolor="#ffffff" style="padding:32px 27px 28px;border:1px solid #cfd4d8;border-top:0;border-radius:0 0 8px 8px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#151719;">
                      <h1 style="margin:0 0 16px;font-size:32px;line-height:1.15;font-weight:bold;">Reset your password</h1>
                      <p style="margin:0 0 24px;">Use the button below to choose a new password for your {{appName}} account.</p>

                      <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                        <tr>
                          <td align="center" bgcolor="#d5fa39" style="border-radius:6px;mso-padding-alt:13px 22px;">
                            <a href="{{actionUrl}}" style="display:inline-block;padding:13px 22px;mso-padding-alt:0;font-size:16px;line-height:20px;font-weight:bold;color:#151719;text-decoration:none;">Reset password</a>
                          </td>
                        </tr>
                      </table>

                      <p style="margin:18px 0 0;color:#46525b;font-size:14px;line-height:21px;">
                        Button not working? <a href="{{actionUrl}}" style="color:#374151;text-decoration:underline;">Open the reset page</a>
                      </p>

                      <p style="margin:22px 0 0;padding-top:16px;border-top:1px solid #d6dade;color:#46525b;font-size:14px;line-height:21px;">
                        If you didn’t request a password reset, you can ignore this email.
                      </p>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:16px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#46525b;">
                      {{appName}} · Earn every watt.
                    </td>
                  </tr>
                </table>
                <!--[if mso]></td></tr></table><![endif]-->
              </td>
            </tr>
          </table>
        </body>
        </html>
        """;

    internal const string PreviousHtml = """
        <!doctype html>
        <html lang="en">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Reset your password</title>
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
                  <h1 style="margin:0 0 16px;font-size:25px;line-height:1.25;">Reset your password</h1>
                  <p style="margin:0 0 24px;">We received a request to reset the password for your {{appName}} account.</p>
                  <table role="presentation" cellspacing="0" cellpadding="0">
                    <tr><td bgcolor="#d5fa39" style="border-radius:6px;padding:12px 20px;">
                      <a href="{{actionUrl}}" style="display:inline-block;color:#151719;font-weight:bold;text-decoration:underline;">Reset password</a>
                    </td></tr>
                  </table>
                  <p style="margin:24px 0 0;color:#46525b;font-size:14px;">
                    If the button doesn’t work, copy this link into your browser:<br>
                    <a href="{{actionUrl}}" style="color:#0369a1;word-break:break-all;">{{actionUrl}}</a>
                  </p>
                  <p style="margin:18px 0 0;color:#46525b;font-size:14px;">If you didn’t request a reset, you can ignore this email.</p>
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
}
