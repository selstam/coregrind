using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class PersistLastSignIn : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "last_signed_in_at_utc",
                table: "account_last_active",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.Sql("""
                INSERT INTO account_last_active (user_id, last_active_at_utc, last_signed_in_at_utc)
                SELECT user_id, max(signed_in_at_utc), max(signed_in_at_utc)
                FROM account_sign_ins
                GROUP BY user_id
                ON CONFLICT (user_id) DO UPDATE SET last_signed_in_at_utc = EXCLUDED.last_signed_in_at_utc
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "last_signed_in_at_utc",
                table: "account_last_active");
        }
    }
}
