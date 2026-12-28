using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class SignInFailureWindow : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "failed_count",
                table: "account_sign_in_failures");

            migrationBuilder.AddColumn<DateTimeOffset[]>(
                name: "failed_at_utc",
                table: "account_sign_in_failures",
                type: "timestamp with time zone[]",
                nullable: false,
                defaultValue: new DateTimeOffset[0]);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "failed_at_utc",
                table: "account_sign_in_failures");

            migrationBuilder.AddColumn<int>(
                name: "failed_count",
                table: "account_sign_in_failures",
                type: "integer",
                nullable: false,
                defaultValue: 0);
        }
    }
}
