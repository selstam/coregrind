using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddInactivityReminder : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "inactivity_reminders",
                columns: table => new
                {
                    user_id = table.Column<string>(type: "text", nullable: false),
                    last_sent_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    sent_count = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_inactivity_reminders", x => x.user_id);
                    table.ForeignKey(
                        name: "FK_inactivity_reminders_AspNetUsers_user_id",
                        column: x => x.user_id,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.Sql("""
                INSERT INTO email_templates (template_key, locale, subject, html_body, text_body)
                VALUES (
                  'inactivity-reminder',
                  'en',
                  'Ready for your next ride? 🚴',
                  $$<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ready for your next ride?</title></head><body style="margin:0;padding:0;background-color:#f3f5f6;font-family:Arial,sans-serif;color:#202427;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f3f5f6"><tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;"><tr><td bgcolor="#151719" style="padding:24px 28px;color:#d5fa39;font-size:26px;font-weight:bold;"><img src="{{image:coregrind-app-icon-dark.png}}" alt="CoreGrind" width="160">{{appName}}</td></tr><tr><td bgcolor="#ffffff" style="padding:28px;color:#202427;font-size:16px;line-height:1.55;"><p style="margin:0 0 16px;">Hi {{firstName}},</p><p>It’s been a little while since we saw you on <strong>{{appName}}</strong>. Breaks happen, and you can pick things up again whenever it suits you.</p><p>{{lastRideLine}}</p><h1 style="margin:24px 0 12px;font-size:22px;">Ease back in</h1><p>Start with something short and easy, and see how your legs feel. If the targets seem too high after a break, lower the intensity and build up again from there.</p><table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:24px;"><tr><td bgcolor="#d5fa39" style="border-radius:6px;padding:12px 20px;"><a href="{{libraryUrl}}" style="display:inline-block;color:#151719;font-weight:bold;text-decoration:underline;">Find a workout</a></td></tr></table><h2 style="margin:28px 0 12px;font-size:20px;">Were you following a plan?</h2><p>You don’t have to catch up on what you missed. Open your calendar to move your sessions, or choose a new plan that suits you better now.</p><table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:24px;"><tr><td bgcolor="#d5fa39" style="border-radius:6px;padding:12px 20px;"><a href="{{calendarUrl}}" style="display:inline-block;color:#151719;font-weight:bold;text-decoration:underline;">Open your calendar</a></td></tr></table><h2 style="margin:28px 0 12px;font-size:20px;">Did something get in the way?</h2><p>If something in {{appName}} didn’t work for you, we’d like to hear about it in our <a href="https://github.com/selstam/coregrind/issues" style="color:#0369a1;">GitHub issue tracker</a>.</p><p>See you on the bike!</p><p><strong>The CoreGrind Team</strong></p><p><em>Your training. Your goals. Your grind.</em></p><p style="margin:24px 0 0;color:#46525b;font-size:14px;">If the workout button doesn’t work, copy this link into your browser:<br><a href="{{libraryUrl}}" style="color:#0369a1;word-break:break-all;">{{libraryUrl}}</a></p><p style="margin:16px 0 0;color:#46525b;font-size:14px;">If the calendar button doesn’t work, copy this link into your browser:<br><a href="{{calendarUrl}}" style="color:#0369a1;word-break:break-all;">{{calendarUrl}}</a></p><p style="margin:16px 0 0;color:#46525b;font-size:14px;">We send this about once a month while you’re away, up to three times. To stop training reminders, change your <a href="{{emailSettingsUrl}}" style="color:#0369a1;">email preferences</a>.</p></td></tr><tr><td style="padding:16px 28px;color:#46525b;font-size:13px;">{{appName}} · Earn every watt.</td></tr></table></td></tr></table></body></html>$$,
                  $$Ready for your next ride? 🚴

                  Hi {{firstName}},

                  It’s been a little while since we saw you on CoreGrind. Breaks happen, and you can pick things up again whenever it suits you.

                  {{lastRideLine}}

                  Ease back in

                  Start with something short and easy, and see how your legs feel. If the targets seem too high after a break, lower the intensity and build up again from there.

                  Find a workout: {{libraryUrl}}

                  Were you following a plan?

                  You don’t have to catch up on what you missed. Open your calendar to move your sessions, or choose a new plan that suits you better now.

                  Open your calendar: {{calendarUrl}}

                  Did something get in the way?

                  If something in CoreGrind didn’t work for you, we’d like to hear about it in our GitHub issue tracker (https://github.com/selstam/coregrind/issues).

                  See you on the bike!

                  The CoreGrind Team

                  Your training. Your goals. Your grind.

                  We send this about once a month while you’re away, up to three times. To stop training reminders, change your email preferences: {{emailSettingsUrl}}

                  CoreGrind · Earn every watt.$$)
                ON CONFLICT (template_key, locale) DO NOTHING;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "inactivity_reminders");
        }
    }
}
