using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddPersonalWorkoutFocus : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<double>(
                name: "intensity_factor",
                table: "library_entries",
                type: "double precision",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "training_focus",
                table: "library_entries",
                type: "character varying(16)",
                maxLength: 16,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "intensity_factor",
                table: "library_entries");

            migrationBuilder.DropColumn(
                name: "training_focus",
                table: "library_entries");
        }
    }
}
