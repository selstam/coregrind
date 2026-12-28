using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class LinkCalendarActivities : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "activity_id",
                table: "training_calendar_entries",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "calendar_match_state",
                table: "activities",
                type: "character varying(16)",
                maxLength: 16,
                nullable: true);

            migrationBuilder.AddColumn<DateOnly>(
                name: "local_start_date",
                table: "activities",
                type: "date",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_training_calendar_entries_user_id_activity_id",
                table: "training_calendar_entries",
                columns: new[] { "user_id", "activity_id" },
                unique: true);

            migrationBuilder.AddForeignKey(
                name: "FK_training_calendar_entries_activities_user_id_activity_id",
                table: "training_calendar_entries",
                columns: new[] { "user_id", "activity_id" },
                principalTable: "activities",
                principalColumns: new[] { "user_id", "id" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_training_calendar_entries_activities_user_id_activity_id",
                table: "training_calendar_entries");

            migrationBuilder.DropIndex(
                name: "IX_training_calendar_entries_user_id_activity_id",
                table: "training_calendar_entries");

            migrationBuilder.DropColumn(
                name: "activity_id",
                table: "training_calendar_entries");

            migrationBuilder.DropColumn(
                name: "calendar_match_state",
                table: "activities");

            migrationBuilder.DropColumn(
                name: "local_start_date",
                table: "activities");
        }
    }
}
