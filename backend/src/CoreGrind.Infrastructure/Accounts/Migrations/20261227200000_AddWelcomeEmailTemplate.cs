using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations;

[DbContext(typeof(AccountDbContext))]
[Migration("20261227200000_AddWelcomeEmailTemplate")]
public partial class AddWelcomeEmailTemplate : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) =>
        migrationBuilder.Sql("""
            INSERT INTO email_templates (template_key, locale, subject, html_body, text_body)
            VALUES (
              'welcome',
              'en',
              'Welcome to CoreGrind – Let''s get riding! 🚴',
              $$<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Welcome to CoreGrind</title></head><body style="margin:0;padding:0;background-color:#f3f5f6;font-family:Arial,sans-serif;color:#202427;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f3f5f6"><tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;"><tr><td bgcolor="#151719" style="padding:24px 28px;color:#d5fa39;font-size:26px;font-weight:bold;"><img src="{{image:coregrind-app-icon-dark.png}}" alt="CoreGrind" width="160">{{appName}}</td></tr><tr><td bgcolor="#ffffff" style="padding:28px;color:#202427;font-size:16px;line-height:1.55;"><p style="margin:0 0 16px;">Hi {{firstName}},</p><p>Welcome to <strong>{{appName}}</strong> – your new home for indoor cycling and structured training!</p><p>Whether you're building fitness, chasing a new FTP, preparing for an event or simply enjoying time on the bike, {{appName}} is here to help you make every ride count.</p><h2 style="margin:24px 0 12px;font-size:20px;">Your account is ready. Let's get started!</h2><ul style="padding-left:22px;"><li style="margin:0 0 8px;"><strong>Connect your equipment</strong> – Pair your smart trainer, power meter, heart rate monitor and other cycling sensors.</li><li style="margin:0 0 8px;"><strong>Explore the workout library</strong> – Discover structured workouts that match your goals, fitness level and available time.</li><li style="margin:0 0 8px;"><strong>Find your FTP</strong> – If you're unsure about your current FTP, complete one of our FTP tests to establish your training baseline.</li><li style="margin:0 0 8px;"><strong>Explore training plans</strong> – Give your training some structure and work towards your personal goals.</li><li><strong>Start riding!</strong> – Complete your first workout and track your progress, one ride at a time.</li></ul><table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:24px;"><tr><td bgcolor="#d5fa39" style="border-radius:6px;padding:12px 20px;"><a href="{{coreGrindUrl}}" style="display:inline-block;color:#151719;font-weight:bold;text-decoration:underline;">Let's get riding</a></td></tr></table><h2 style="margin:28px 0 12px;font-size:20px;">Built for cyclists, not subscriptions</h2><p>CoreGrind is built on a simple belief: structured cycling training should be accessible to everyone. No subscriptions, no paywalls and no premium tiers. Just you, your bike and your goals.</p><h2 style="margin:28px 0 12px;font-size:20px;">Help shape the future of CoreGrind</h2><p>CoreGrind is continuously evolving, and your feedback is always appreciated. Found a bug? Have an idea for a new feature? Something not working quite as expected?</p><p>Head over to our <a href="https://github.com/selstam/coregrind/issues" style="color:#0369a1;">GitHub issue tracker</a> to report bugs, suggest improvements or share your ideas. Your contributions help make CoreGrind better for everyone.</p><p style="margin:24px 0 0;color:#46525b;font-size:14px;">If the button doesn’t work, copy this link into your browser:<br><a href="{{coreGrindUrl}}" style="color:#0369a1;word-break:break-all;">{{coreGrindUrl}}</a></p><p>Thanks for being part of the CoreGrind community.</p><p>See you on the bike!</p><p><strong>The CoreGrind Team</strong></p><p><em>Your training. Your goals. Your grind.</em></p></td></tr><tr><td style="padding:16px 28px;color:#46525b;font-size:13px;">{{appName}} · Earn every watt.</td></tr></table></td></tr></table></body></html>$$,
              $$Welcome to CoreGrind

              Hi {{firstName}},

              Welcome to CoreGrind – your new home for indoor cycling and structured training!

              Whether you’re building fitness, chasing a new FTP, preparing for an event or simply enjoying time on the bike, CoreGrind is here to help you make every ride count.

              Your account is ready. Let’s get started!

              - Connect your equipment – Pair your smart trainer, power meter, heart rate monitor and other cycling sensors.
              - Explore the workout library – Discover structured workouts that match your goals, fitness level and available time.
              - Find your FTP – If you’re unsure about your current FTP, complete one of our FTP tests to establish your training baseline.
              - Explore training plans – Give your training some structure and work towards your personal goals.
              - Start riding! – Complete your first workout and track your progress, one ride at a time.

              Let’s get riding: {{coreGrindUrl}}

              Built for cyclists, not subscriptions

              CoreGrind is built on a simple belief: structured cycling training should be accessible to everyone. No subscriptions, no paywalls and no premium tiers. Just you, your bike and your goals.

              Help shape the future of CoreGrind

              CoreGrind is continuously evolving, and your feedback is always appreciated. Found a bug? Have an idea for a new feature? Something not working quite as expected?

              Head over to our GitHub issue tracker (https://github.com/selstam/coregrind/issues) to report bugs, suggest improvements or share your ideas. Your contributions help make CoreGrind better for everyone.

              If the button doesn’t work, copy this link into your browser: {{coreGrindUrl}}

              Thanks for being part of the CoreGrind community.

              See you on the bike!

              The CoreGrind Team

              Your training. Your goals. Your grind.

              CoreGrind · Earn every watt.$$)
            ON CONFLICT (template_key, locale) DO NOTHING;
            """);

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // This data-only migration cannot distinguish seeded content from operator edits safely.
    }
}
