using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddFirstWorkoutReminder : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "registered_at_utc",
                table: "AspNetUsers",
                type: "timestamp with time zone",
                nullable: true);

            // Registration dates were not stored before. Use the earliest trace of each existing account,
            // so a recent registration still gets its full week. Accounts without a trace stay null.
            migrationBuilder.Sql("""
                UPDATE "AspNetUsers" AS account
                SET registered_at_utc = LEAST(
                    (SELECT MIN(signed_in_at_utc) FROM account_sign_ins WHERE user_id = account."Id"),
                    (SELECT completed_at_utc FROM rider_profiles WHERE user_id = account."Id"));
                """);

            migrationBuilder.CreateTable(
                name: "first_workout_reminder_claims",
                columns: table => new
                {
                    user_id = table.Column<string>(type: "text", nullable: false),
                    claimed_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_first_workout_reminder_claims", x => x.user_id);
                    table.ForeignKey(
                        name: "FK_first_workout_reminder_claims_AspNetUsers_user_id",
                        column: x => x.user_id,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.Sql("""
                INSERT INTO email_templates (template_key, locale, subject, html_body, text_body)
                VALUES (
                  'first-workout-reminder',
                  'en',
                  'Ready for your first ride? 🚴',
                  $$<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ready for your first ride?</title></head><body style="margin:0;padding:0;background-color:#f3f5f6;font-family:Arial,sans-serif;color:#202427;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f3f5f6"><tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;"><tr><td bgcolor="#151719" style="padding:24px 28px;color:#d5fa39;font-size:26px;font-weight:bold;"><img src="{{image:coregrind-app-icon-dark.png}}" alt="CoreGrind" width="160">{{appName}}</td></tr><tr><td bgcolor="#ffffff" style="padding:28px;color:#202427;font-size:16px;line-height:1.55;"><p style="margin:0 0 16px;">Hi {{firstName}},</p><p>You joined <strong>{{appName}}</strong> a little while ago, and your first workout is still waiting for you. Life gets busy, so there’s no rush. If you’re not sure where to begin, here’s an easy way in.</p><h1 style="margin:24px 0 12px;font-size:22px;">Start small</h1><p>Your first ride doesn’t have to be long or hard. Pick a short, easy workout, get on the bike and see how it feels. You can save the big efforts for later.</p><table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:24px;"><tr><td bgcolor="#d5fa39" style="border-radius:6px;padding:12px 20px;"><a href="{{libraryUrl}}" style="display:inline-block;color:#151719;font-weight:bold;text-decoration:underline;">Find your first workout</a></td></tr></table><h2 style="margin:28px 0 12px;font-size:20px;">Three steps to get rolling</h2><ol style="padding-left:22px;"><li><strong>Choose a workout</strong> from the library. Look for an easy one that fits the time you have.</li><li><strong>Connect your equipment.</strong> Open {{appName}} in Chrome or Edge, with Bluetooth turned on, and pair your trainer and sensors. No trainer? You can still follow along without one.</li><li><strong>Press start and ride.</strong> {{appName}} guides you through each interval.</li></ol><h2 style="margin:28px 0 12px;font-size:20px;">Prefer to have a plan?</h2><p>If you’d rather not choose a workout every time, a training plan puts your sessions in the calendar for you.</p><table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:24px;"><tr><td bgcolor="#d5fa39" style="border-radius:6px;padding:12px 20px;"><a href="{{plansUrl}}" style="display:inline-block;color:#151719;font-weight:bold;text-decoration:underline;">Browse training plans</a></td></tr></table><h2 style="margin:28px 0 12px;font-size:20px;">What you’ll get from your first ride</h2><p>Once you’ve finished a workout, you’ll see your ride in detail, and {{appName}} can start building your performance history. Every ride after that adds to the picture.</p><h2 style="margin:28px 0 12px;font-size:20px;">Did something get in the way?</h2><p>If you had trouble connecting your equipment, or something didn’t work as expected, we’d like to help. Tell us about it in our <a href="https://github.com/selstam/coregrind/issues" style="color:#0369a1;">GitHub issue tracker</a>, and include your trainer model and browser if you can.</p><p>See you on the bike!</p><p><strong>The CoreGrind Team</strong></p><p><em>Your training. Your goals. Your grind.</em></p><p style="margin:24px 0 0;color:#46525b;font-size:14px;">If the workout button doesn’t work, copy this link into your browser:<br><a href="{{libraryUrl}}" style="color:#0369a1;word-break:break-all;">{{libraryUrl}}</a></p><p style="margin:16px 0 0;color:#46525b;font-size:14px;">If the training plans button doesn’t work, copy this link into your browser:<br><a href="{{plansUrl}}" style="color:#0369a1;word-break:break-all;">{{plansUrl}}</a></p><p style="margin:16px 0 0;color:#46525b;font-size:14px;">We send this reminder once. To stop training reminders, change your <a href="{{emailSettingsUrl}}" style="color:#0369a1;">email preferences</a>.</p></td></tr><tr><td style="padding:16px 28px;color:#46525b;font-size:13px;">{{appName}} · Earn every watt.</td></tr></table></td></tr></table></body></html>$$,
                  $$Ready for your first ride? 🚴

                  Hi {{firstName}},

                  You joined CoreGrind a little while ago, and your first workout is still waiting for you. Life gets busy, so there’s no rush. If you’re not sure where to begin, here’s an easy way in.

                  Start small

                  Your first ride doesn’t have to be long or hard. Pick a short, easy workout, get on the bike and see how it feels. You can save the big efforts for later.

                  Find your first workout: {{libraryUrl}}

                  Three steps to get rolling

                  1. Choose a workout from the library. Look for an easy one that fits the time you have.
                  2. Connect your equipment. Open CoreGrind in Chrome or Edge, with Bluetooth turned on, and pair your trainer and sensors. No trainer? You can still follow along without one.
                  3. Press start and ride. CoreGrind guides you through each interval.

                  Prefer to have a plan?

                  If you’d rather not choose a workout every time, a training plan puts your sessions in the calendar for you.

                  Browse training plans: {{plansUrl}}

                  What you’ll get from your first ride

                  Once you’ve finished a workout, you’ll see your ride in detail, and CoreGrind can start building your performance history. Every ride after that adds to the picture.

                  Did something get in the way?

                  If you had trouble connecting your equipment, or something didn’t work as expected, we’d like to help. Tell us about it in our GitHub issue tracker (https://github.com/selstam/coregrind/issues), and include your trainer model and browser if you can.

                  See you on the bike!

                  The CoreGrind Team

                  Your training. Your goals. Your grind.

                  We send this reminder once. To stop training reminders, change your email preferences: {{emailSettingsUrl}}

                  CoreGrind · Earn every watt.$$)
                ON CONFLICT (template_key, locale) DO NOTHING;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "first_workout_reminder_claims");

            migrationBuilder.DropColumn(
                name: "registered_at_utc",
                table: "AspNetUsers");
        }
    }
}
