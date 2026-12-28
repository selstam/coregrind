using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class ActivityFitnessMetrics : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Existing rides were recorded by CoreGrind. Their metrics stay at version 0 and are
            // calculated on first use, so the migration does not read every recording (ADR 0042).
            migrationBuilder.AddColumn<string>(
                name: "origin",
                table: "activities",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "recorded");

            migrationBuilder.AddColumn<double>(
                name: "training_stress_score",
                table: "activities",
                type: "double precision",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "power_curve",
                table: "activities",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "metrics_version",
                table: "activities",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateIndex(
                name: "IX_activities_user_id_upload_hash",
                table: "activities",
                columns: new[] { "user_id", "upload_hash" },
                unique: true,
                filter: "origin = 'fitImport'");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_activities_user_id_upload_hash",
                table: "activities");

            migrationBuilder.DropColumn(
                name: "origin",
                table: "activities");

            migrationBuilder.DropColumn(
                name: "training_stress_score",
                table: "activities");

            migrationBuilder.DropColumn(
                name: "power_curve",
                table: "activities");

            migrationBuilder.DropColumn(
                name: "metrics_version",
                table: "activities");
        }
    }
}
