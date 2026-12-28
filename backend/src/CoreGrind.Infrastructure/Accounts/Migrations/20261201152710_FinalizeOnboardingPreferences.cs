using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class FinalizeOnboardingPreferences : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "onboarding_step",
                table: "rider_profiles");

            migrationBuilder.AddColumn<string>(
                name: "country_code",
                table: "rider_profiles",
                type: "character varying(2)",
                maxLength: 2,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "first_name",
                table: "rider_profiles",
                type: "character varying(80)",
                maxLength: 80,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "last_name",
                table: "rider_profiles",
                type: "character varying(80)",
                maxLength: 80,
                nullable: false,
                defaultValue: "");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "country_code",
                table: "rider_profiles");

            migrationBuilder.DropColumn(
                name: "first_name",
                table: "rider_profiles");

            migrationBuilder.DropColumn(
                name: "last_name",
                table: "rider_profiles");

            migrationBuilder.AddColumn<int>(
                name: "onboarding_step",
                table: "rider_profiles",
                type: "integer",
                nullable: false,
                defaultValue: 0);
        }
    }
}
