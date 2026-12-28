using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddFirstWorkoutEmail : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "first_workout_email_claims",
                columns: table => new
                {
                    user_id = table.Column<string>(type: "text", nullable: false),
                    claimed_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_first_workout_email_claims", x => x.user_id);
                    table.ForeignKey(
                        name: "FK_first_workout_email_claims_AspNetUsers_user_id",
                        column: x => x.user_id,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.Sql("""
                INSERT INTO email_templates (template_key, locale, subject, html_body, text_body)
                VALUES (
                  'first-workout',
                  'en',
                  'First ride in the books! 🎉',
                  $$<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>First ride in the books</title></head><body style="margin:0;padding:0;background-color:#f3f5f6;font-family:Arial,sans-serif;color:#202427;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f3f5f6"><tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;"><tr><td bgcolor="#151719" style="padding:24px 28px;color:#d5fa39;font-size:26px;font-weight:bold;"><img src="{{image:coregrind-app-icon-dark.png}}" alt="CoreGrind" width="160">{{appName}}</td></tr><tr><td bgcolor="#ffffff" style="padding:28px;color:#202427;font-size:16px;line-height:1.55;"><p style="margin:0 0 16px;">Hi {{firstName}},</p><p>Congratulations – you’ve just completed your first workout with <strong>{{appName}}!</strong></p><p>Every great cycling journey starts somewhere, and you’ve just taken your first pedal strokes with us.</p><h1 style="margin:24px 0 12px;font-size:22px;">Your first ride</h1><ul style="padding-left:22px;"><li><strong>Workout:</strong> {{workoutName}}</li><li><strong>Duration:</strong> {{duration}}</li><li><strong>Average power:</strong> {{averagePower}}</li><li><strong>Normalized Power (NP):</strong> {{normalizedPower}}</li><li><strong>Intensity Factor (IF):</strong> {{intensityFactor}}</li><li><strong>Training Stress Score (TSS):</strong> {{tss}}</li></ul><table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:24px;"><tr><td bgcolor="#d5fa39" style="border-radius:6px;padding:12px 20px;"><a href="{{activityUrl}}" style="display:inline-block;color:#151719;font-weight:bold;text-decoration:underline;">View your activity</a></td></tr></table><h2 style="margin:28px 0 12px;font-size:20px;">Discover your performance</h2><p>Your first workout is also the starting point for your performance history.</p><p>Head over to the <strong>Performance</strong> section in {{appName}} to explore your power profile, track your FTP development and follow your fitness over time.</p><p>As you complete more workouts, {{appName}} will build a more complete picture of your strengths, training progress and capabilities as a cyclist.</p><table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:24px;"><tr><td bgcolor="#d5fa39" style="border-radius:6px;padding:12px 20px;"><a href="{{performanceUrl}}" style="display:inline-block;color:#151719;font-weight:bold;text-decoration:underline;">Explore your performance</a></td></tr></table><h2 style="margin:28px 0 12px;font-size:20px;">Keep the momentum going</h2><p>Progress isn’t about one extraordinary workout. It’s about showing up, staying consistent and enjoying the journey.</p><ul style="padding-left:22px;"><li>Explore the workout library and find your next challenge.</li><li>Follow a structured training plan to work towards your goals.</li><li>Watch your fitness develop over time.</li></ul><p>And remember, recovery is part of training too!</p><h2 style="margin:28px 0 12px;font-size:20px;">How was your first ride?</h2><p>We’re always looking to improve {{appName}}. If something didn’t work as expected or you have ideas for making the experience even better, we’d love to hear from you through our <a href="https://github.com/selstam/coregrind/issues" style="color:#0369a1;">GitHub issue tracker</a>.</p><p>Here’s to many more kilometres together!</p><p>See you on the bike!</p><p><strong>The CoreGrind Team</strong></p><p><em>Your training. Your goals. Your grind.</em></p><p style="margin:24px 0 0;color:#46525b;font-size:14px;">If the activity button doesn’t work, copy this link into your browser:<br><a href="{{activityUrl}}" style="color:#0369a1;word-break:break-all;">{{activityUrl}}</a></p><p style="margin:16px 0 0;color:#46525b;font-size:14px;">If the performance button doesn’t work, copy this link into your browser:<br><a href="{{performanceUrl}}" style="color:#0369a1;word-break:break-all;">{{performanceUrl}}</a></p></td></tr><tr><td style="padding:16px 28px;color:#46525b;font-size:13px;">{{appName}} · Earn every watt.</td></tr></table></td></tr></table></body></html>$$,
                  $$First ride in the books! 🎉

                  Hi {{firstName}},

                  Congratulations – you’ve just completed your first workout with CoreGrind!

                  Every great cycling journey starts somewhere, and you’ve just taken your first pedal strokes with us.

                  Your first ride

                  Workout: {{workoutName}}
                  Duration: {{duration}}
                  Average power: {{averagePower}}
                  Normalized Power (NP): {{normalizedPower}}
                  Intensity Factor (IF): {{intensityFactor}}
                  Training Stress Score (TSS): {{tss}}

                  View your activity: {{activityUrl}}

                  Discover your performance

                  Your first workout is also the starting point for your performance history.

                  Head over to the Performance section in CoreGrind to explore your power profile, track your FTP development and follow your fitness over time.

                  As you complete more workouts, CoreGrind will build a more complete picture of your strengths, training progress and capabilities as a cyclist.

                  Explore your performance: {{performanceUrl}}

                  Keep the momentum going

                  Progress isn’t about one extraordinary workout. It’s about showing up, staying consistent and enjoying the journey.

                  - Explore the workout library and find your next challenge.
                  - Follow a structured training plan to work towards your goals.
                  - Watch your fitness develop over time.

                  And remember, recovery is part of training too!

                  How was your first ride?

                  We’re always looking to improve CoreGrind. If something didn’t work as expected or you have ideas for making the experience even better, we’d love to hear from you through our GitHub issue tracker (https://github.com/selstam/coregrind/issues).

                  Here’s to many more kilometres together!

                  See you on the bike!

                  The CoreGrind Team

                  Your training. Your goals. Your grind.

                  CoreGrind · Earn every watt.$$)
                ON CONFLICT (template_key, locale) DO NOTHING;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "first_workout_email_claims");
        }
    }
}
