using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddRiderProfiles : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "measurement_changes",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: false),
                    effective_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    weight_kg = table.Column<double>(type: "double precision", nullable: true),
                    ftp_watts = table.Column<double>(type: "double precision", nullable: true),
                    ftp_status = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_measurement_changes", x => x.id);
                    table.ForeignKey(
                        name: "FK_measurement_changes_AspNetUsers_user_id",
                        column: x => x.user_id,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "rider_profiles",
                columns: table => new
                {
                    user_id = table.Column<string>(type: "text", nullable: false),
                    revision = table.Column<int>(type: "integer", nullable: false),
                    onboarding_version = table.Column<int>(type: "integer", nullable: false),
                    onboarding_step = table.Column<int>(type: "integer", nullable: false),
                    completed_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    updated_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    display_name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    equipment_intent = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    ftp_status = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    ftp_watts = table.Column<double>(type: "double precision", nullable: true),
                    height_meters = table.Column<double>(type: "double precision", nullable: true),
                    locale = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    theme_appearance = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    theme_family = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    time_zone = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    unit_system = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    weight_kg = table.Column<double>(type: "double precision", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_rider_profiles", x => x.user_id);
                    table.ForeignKey(
                        name: "FK_rider_profiles_AspNetUsers_user_id",
                        column: x => x.user_id,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_measurement_changes_user_id_effective_at_utc",
                table: "measurement_changes",
                columns: new[] { "user_id", "effective_at_utc" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "measurement_changes");

            migrationBuilder.DropTable(
                name: "rider_profiles");
        }
    }
}
