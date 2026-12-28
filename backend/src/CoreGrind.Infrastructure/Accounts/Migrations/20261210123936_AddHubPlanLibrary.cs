using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddHubPlanLibrary : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "hub_plan_revisions",
                columns: table => new
                {
                    source = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    version = table.Column<int>(type: "integer", nullable: false),
                    is_current = table.Column<bool>(type: "boolean", nullable: false),
                    retracted = table.Column<bool>(type: "boolean", nullable: false),
                    blocked = table.Column<bool>(type: "boolean", nullable: false),
                    issue = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: true),
                    last_attempt_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    name = table.Column<string>(type: "character varying(160)", maxLength: 160, nullable: true),
                    content_hash = table.Column<string>(type: "character varying(71)", maxLength: 71, nullable: true),
                    entry = table.Column<string>(type: "json", nullable: true),
                    required_workout_count = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_hub_plan_revisions", x => new { x.source, x.id, x.version });
                });

            migrationBuilder.CreateTable(
                name: "hub_sync_cursors",
                columns: table => new
                {
                    source = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    sequence = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_hub_sync_cursors", x => x.source);
                });

            migrationBuilder.CreateTable(
                name: "hub_workout_revisions",
                columns: table => new
                {
                    source = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    version = table.Column<int>(type: "integer", nullable: false),
                    retracted = table.Column<bool>(type: "boolean", nullable: false),
                    content_hash = table.Column<string>(type: "character varying(71)", maxLength: 71, nullable: true),
                    entry = table.Column<string>(type: "json", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_hub_workout_revisions", x => new { x.source, x.id, x.version });
                });

            migrationBuilder.CreateTable(
                name: "hub_plan_workouts",
                columns: table => new
                {
                    source = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    plan_id = table.Column<Guid>(type: "uuid", nullable: false),
                    plan_version = table.Column<int>(type: "integer", nullable: false),
                    workout_id = table.Column<Guid>(type: "uuid", nullable: false),
                    workout_version = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_hub_plan_workouts", x => new { x.source, x.plan_id, x.plan_version, x.workout_id, x.workout_version });
                    table.ForeignKey(
                        name: "FK_hub_plan_workouts_hub_plan_revisions_source_plan_id_plan_ve~",
                        columns: x => new { x.source, x.plan_id, x.plan_version },
                        principalTable: "hub_plan_revisions",
                        principalColumns: new[] { "source", "id", "version" },
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_hub_plan_workouts_hub_workout_revisions_source_workout_id_w~",
                        columns: x => new { x.source, x.workout_id, x.workout_version },
                        principalTable: "hub_workout_revisions",
                        principalColumns: new[] { "source", "id", "version" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_hub_plan_revisions_source_is_current",
                table: "hub_plan_revisions",
                columns: new[] { "source", "is_current" });

            migrationBuilder.CreateIndex(
                name: "IX_hub_plan_workouts_source_workout_id_workout_version",
                table: "hub_plan_workouts",
                columns: new[] { "source", "workout_id", "workout_version" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "hub_plan_workouts");

            migrationBuilder.DropTable(
                name: "hub_sync_cursors");

            migrationBuilder.DropTable(
                name: "hub_plan_revisions");

            migrationBuilder.DropTable(
                name: "hub_workout_revisions");
        }
    }
}
