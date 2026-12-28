using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Infrastructure;
using CoreGrind.Infrastructure.Accounts;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations;

[DbContext(typeof(AccountDbContext))]
[Migration("20261227190000_AddFriendRequestEmailTemplate")]
public partial class AddFriendRequestEmailTemplate : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) =>
        migrationBuilder.Sql("""
            INSERT INTO email_templates (template_key, locale, subject, html_body, text_body)
            VALUES (
              'friend-request',
              'en',
              'You have a friend request on {{appName}}',
              '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Friend request</title></head><body style="margin:0;padding:0;background-color:#f3f5f6;font-family:Arial,sans-serif;color:#202427;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f3f5f6"><tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;"><tr><td bgcolor="#151719" style="padding:24px 28px;color:#d5fa39;font-size:26px;font-weight:bold;"><img src="{{image:coregrind-app-icon-dark.png}}" alt="CoreGrind" width="160">{{appName}}</td></tr><tr><td bgcolor="#ffffff" style="padding:28px;color:#202427;font-size:16px;line-height:1.55;"><h1 style="margin:0 0 16px;font-size:25px;line-height:1.25;">You have a friend request</h1><p style="margin:0 0 24px;">{{senderName}} wants to connect with you on {{appName}}.</p><table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#d5fa39" style="border-radius:6px;padding:12px 20px;"><a href="{{actionUrl}}" style="display:inline-block;color:#151719;font-weight:bold;text-decoration:underline;">View friend request</a></td></tr></table><p style="margin:24px 0 0;color:#46525b;font-size:14px;">If the button doesn’t work, copy this link into your browser:<br><a href="{{actionUrl}}" style="color:#0369a1;word-break:break-all;">{{actionUrl}}</a></p></td></tr><tr><td style="padding:16px 28px;color:#46525b;font-size:13px;">{{appName}} · Earn every watt.</td></tr></table></td></tr></table></body></html>',
              'CoreGrind

              You have a friend request

              {{senderName}} wants to connect with you on {{appName}}.

              View friend request: {{actionUrl}}

              {{appName}} · Earn every watt.'
            )
            ON CONFLICT (template_key, locale) DO NOTHING;
            """);

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // This data-only migration cannot distinguish seeded content from operator edits safely.
    }
}
