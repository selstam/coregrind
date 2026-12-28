using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace CoreGrind.Infrastructure.Accounts.Migrations;

[DbContext(typeof(AccountDbContext))]
[Migration("20261204235500_LockOfficialRampIntensity")]
public sealed class LockOfficialRampIntensity : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        UPDATE community_workouts
        SET definition = jsonb_set(definition, '{disableIntensityChange}', 'true'::jsonb)
        WHERE id = '00000000-0000-4000-8000-0000000f7103'
          AND original_id IS NULL;
        """);

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        UPDATE community_workouts
        SET definition = definition - 'disableIntensityChange'
        WHERE id = '00000000-0000-4000-8000-0000000f7103'
          AND original_id IS NULL;
        """);
}
