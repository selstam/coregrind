using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddTrainingCalendar : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "activated_training_plans",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: false),
                    source = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    hub_plan_id = table.Column<Guid>(type: "uuid", nullable: false),
                    hub_plan_version = table.Column<int>(type: "integer", nullable: false),
                    name = table.Column<string>(type: "character varying(160)", maxLength: 160, nullable: false),
                    start_date = table.Column<DateOnly>(type: "date", nullable: false),
                    week_focuses = table.Column<string[]>(type: "text[]", nullable: false),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_activated_training_plans", x => x.id);
                    table.UniqueConstraint("AK_activated_training_plans_user_id_id", x => new { x.user_id, x.id });
                    table.ForeignKey(
                        name: "FK_activated_training_plans_AspNetUsers_user_id",
                        column: x => x.user_id,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_activated_training_plans_hub_plan_revisions_source_hub_plan~",
                        columns: x => new { x.source, x.hub_plan_id, x.hub_plan_version },
                        principalTable: "hub_plan_revisions",
                        principalColumns: new[] { "source", "id", "version" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "training_calendar_entries",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: false),
                    plan_id = table.Column<Guid>(type: "uuid", nullable: true),
                    plan_session_id = table.Column<Guid>(type: "uuid", nullable: true),
                    position = table.Column<int>(type: "integer", nullable: false),
                    original_date = table.Column<DateOnly>(type: "date", nullable: false),
                    scheduled_date = table.Column<DateOnly>(type: "date", nullable: false),
                    original_workout = table.Column<string>(type: "jsonb", nullable: false),
                    replacement_workout = table.Column<string>(type: "jsonb", nullable: true),
                    status = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    revision = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_training_calendar_entries", x => x.id);
                    table.ForeignKey(
                        name: "FK_training_calendar_entries_AspNetUsers_user_id",
                        column: x => x.user_id,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_training_calendar_entries_activated_training_plans_user_id_~",
                        columns: x => new { x.user_id, x.plan_id },
                        principalTable: "activated_training_plans",
                        principalColumns: new[] { "user_id", "id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_activated_training_plans_source_hub_plan_id_hub_plan_version",
                table: "activated_training_plans",
                columns: new[] { "source", "hub_plan_id", "hub_plan_version" });

            migrationBuilder.CreateIndex(
                name: "IX_training_calendar_entries_user_id_plan_id_plan_session_id",
                table: "training_calendar_entries",
                columns: new[] { "user_id", "plan_id", "plan_session_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_training_calendar_entries_user_id_scheduled_date",
                table: "training_calendar_entries",
                columns: new[] { "user_id", "scheduled_date" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "training_calendar_entries");

            migrationBuilder.DropTable(
                name: "activated_training_plans");
        }
    }
}
