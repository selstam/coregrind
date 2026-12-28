using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddAccountInvitations : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "invitation_tickets",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    digest = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    redeemed_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    redeemed_by_username = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: true),
                    revoked_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_invitation_tickets", x => x.id);
                    table.CheckConstraint("ck_invitation_ticket_status", "(redeemed_at_utc IS NULL) = (redeemed_by_username IS NULL) AND (redeemed_at_utc IS NULL OR revoked_at_utc IS NULL)");
                });

            migrationBuilder.CreateTable(
                name: "registration_policy",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false),
                    open_registration = table.Column<bool>(type: "boolean", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_registration_policy", x => x.id);
                    table.CheckConstraint("ck_registration_policy_singleton", "id = 1");
                });

            migrationBuilder.InsertData(
                table: "registration_policy",
                columns: new[] { "id", "open_registration" },
                values: new object[] { 1, null });

            migrationBuilder.CreateIndex(
                name: "IX_invitation_tickets_digest",
                table: "invitation_tickets",
                column: "digest",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "invitation_tickets");

            migrationBuilder.DropTable(
                name: "registration_policy");
        }
    }
}
