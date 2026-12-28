using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddDiagnosticBuildIdentity : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "backend_build_id",
                table: "connection_diagnostics",
                type: "character varying(128)",
                maxLength: 128,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "frontend_build_id",
                table: "connection_diagnostics",
                type: "character varying(128)",
                maxLength: 128,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "backend_build_id",
                table: "activity_bluetooth_debug_batches",
                type: "character varying(128)",
                maxLength: 128,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "frontend_build_id",
                table: "activity_bluetooth_debug_batches",
                type: "character varying(128)",
                maxLength: 128,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "backend_build_id",
                table: "connection_diagnostics");

            migrationBuilder.DropColumn(
                name: "frontend_build_id",
                table: "connection_diagnostics");

            migrationBuilder.DropColumn(
                name: "backend_build_id",
                table: "activity_bluetooth_debug_batches");

            migrationBuilder.DropColumn(
                name: "frontend_build_id",
                table: "activity_bluetooth_debug_batches");
        }
    }
}
