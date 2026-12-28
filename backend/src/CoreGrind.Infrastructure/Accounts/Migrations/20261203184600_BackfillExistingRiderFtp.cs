using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace CoreGrind.Infrastructure.Accounts.Migrations;

[DbContext(typeof(AccountDbContext))]
[Migration("20261203184600_BackfillExistingRiderFtp")]
public sealed class BackfillExistingRiderFtp : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            WITH seeded AS (
                INSERT INTO rider_profiles
                    (user_id, revision, onboarding_version, updated_at_utc,
                     first_name, last_name, display_name, locale, time_zone, unit_system,
                     equipment_intent, theme_family, theme_appearance, ftp_watts, ftp_status)
                SELECT "Id", 1, 1, CURRENT_TIMESTAMP, '', '', '', 'en', 'UTC', 'metric',
                       'later', 'coregrind', 'system', 200, 'estimated'
                FROM "AspNetUsers"
                ON CONFLICT (user_id) DO UPDATE
                    SET ftp_watts = EXCLUDED.ftp_watts,
                        ftp_status = EXCLUDED.ftp_status,
                        revision = rider_profiles.revision + 1,
                        updated_at_utc = EXCLUDED.updated_at_utc
                    WHERE rider_profiles.ftp_watts IS NULL
                RETURNING user_id, updated_at_utc, weight_kg, ftp_watts, ftp_status
            )
            INSERT INTO measurement_changes
                (id, user_id, effective_at_utc, weight_kg, ftp_watts, ftp_status)
            SELECT gen_random_uuid(), user_id, updated_at_utc, weight_kg, ftp_watts, ftp_status
            FROM seeded;
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // Keep the accepted measurement and its history if an older app version is restored.
    }
}
