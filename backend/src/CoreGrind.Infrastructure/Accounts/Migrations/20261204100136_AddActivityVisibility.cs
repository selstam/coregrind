using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddActivityVisibility : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "visibility",
                table: "activities",
                type: "character varying(7)",
                maxLength: 7,
                nullable: false,
                defaultValue: "private");

            migrationBuilder.CreateIndex(
                name: "IX_activities_ended_at_utc_user_id_id",
                table: "activities",
                columns: new[] { "ended_at_utc", "user_id", "id" },
                descending: new[] { true, false, false },
                filter: "visibility IN ('public', 'friends')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_activities_visibility",
                table: "activities",
                sql: "visibility IN ('public', 'friends', 'private')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_activities_ended_at_utc_user_id_id",
                table: "activities");

            migrationBuilder.DropCheckConstraint(
                name: "ck_activities_visibility",
                table: "activities");

            migrationBuilder.DropColumn(
                name: "visibility",
                table: "activities");
        }
    }
}
