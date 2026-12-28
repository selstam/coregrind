using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class LinkConnectionDiagnostics : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "session_id",
                table: "connection_diagnostics",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "user_id",
                table: "connection_diagnostics",
                type: "text",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_connection_diagnostics_user_id_session_id",
                table: "connection_diagnostics",
                columns: new[] { "user_id", "session_id" });

            migrationBuilder.AddForeignKey(
                name: "FK_connection_diagnostics_AspNetUsers_user_id",
                table: "connection_diagnostics",
                column: "user_id",
                principalTable: "AspNetUsers",
                principalColumn: "Id",
                onDelete: ReferentialAction.Cascade);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_connection_diagnostics_AspNetUsers_user_id",
                table: "connection_diagnostics");

            migrationBuilder.DropIndex(
                name: "IX_connection_diagnostics_user_id_session_id",
                table: "connection_diagnostics");

            migrationBuilder.DropColumn(
                name: "session_id",
                table: "connection_diagnostics");

            migrationBuilder.DropColumn(
                name: "user_id",
                table: "connection_diagnostics");
        }
    }
}
