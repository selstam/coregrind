using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class ErgOffsetSeconds : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "erg_offset_seconds",
                table: "rider_profiles",
                type: "integer",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "erg_offset_seconds",
                table: "rider_profiles");
        }
    }
}
