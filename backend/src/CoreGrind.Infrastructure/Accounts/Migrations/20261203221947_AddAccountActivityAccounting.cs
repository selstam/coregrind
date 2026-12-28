using System;
using System.Net;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddAccountActivityAccounting : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "browser_family",
                table: "connection_diagnostics",
                type: "character varying(24)",
                maxLength: 24,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "browser_major_version",
                table: "connection_diagnostics",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "operating_system",
                table: "connection_diagnostics",
                type: "character varying(24)",
                maxLength: 24,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "account_last_active",
                columns: table => new
                {
                    user_id = table.Column<string>(type: "text", nullable: false),
                    last_active_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_account_last_active", x => x.user_id);
                    table.ForeignKey(
                        name: "FK_account_last_active_AspNetUsers_user_id",
                        column: x => x.user_id,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "account_sign_ins",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: false),
                    signed_in_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    kind = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    client_ip = table.Column<IPAddress>(type: "inet", nullable: true),
                    browser_family = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    browser_major_version = table.Column<int>(type: "integer", nullable: true),
                    operating_system = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_account_sign_ins", x => x.id);
                    table.ForeignKey(
                        name: "FK_account_sign_ins_AspNetUsers_user_id",
                        column: x => x.user_id,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_account_sign_ins_signed_in_at_utc",
                table: "account_sign_ins",
                column: "signed_in_at_utc");

            migrationBuilder.CreateIndex(
                name: "IX_account_sign_ins_user_id_signed_in_at_utc",
                table: "account_sign_ins",
                columns: new[] { "user_id", "signed_in_at_utc" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "account_last_active");

            migrationBuilder.DropTable(
                name: "account_sign_ins");

            migrationBuilder.DropColumn(
                name: "browser_family",
                table: "connection_diagnostics");

            migrationBuilder.DropColumn(
                name: "browser_major_version",
                table: "connection_diagnostics");

            migrationBuilder.DropColumn(
                name: "operating_system",
                table: "connection_diagnostics");
        }
    }
}
