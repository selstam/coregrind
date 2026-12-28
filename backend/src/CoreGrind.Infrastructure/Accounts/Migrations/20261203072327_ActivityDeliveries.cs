using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class ActivityDeliveries : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "activity_deliveries",
                columns: table => new
                {
                    user_id = table.Column<string>(type: "text", nullable: false),
                    activity_id = table.Column<Guid>(type: "uuid", nullable: false),
                    destination = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    destination_account_id = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    state = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: false),
                    due_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    upload_id = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    remote_activity_id = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    provider_ids_expire_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    checks = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_activity_deliveries", x => new { x.user_id, x.activity_id, x.destination });
                    table.ForeignKey(
                        name: "FK_activity_deliveries_activities_user_id_activity_id",
                        columns: x => new { x.user_id, x.activity_id },
                        principalTable: "activities",
                        principalColumns: new[] { "user_id", "id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "integration_connections",
                columns: table => new
                {
                    user_id = table.Column<string>(type: "text", nullable: false),
                    destination = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    account_id = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    protected_access_token = table.Column<string>(type: "text", nullable: false),
                    protected_refresh_token = table.Column<string>(type: "text", nullable: false),
                    expires_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    connected_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_integration_connections", x => new { x.user_id, x.destination });
                    table.ForeignKey(
                        name: "FK_integration_connections_AspNetUsers_user_id",
                        column: x => x.user_id,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_activity_deliveries_provider_ids_expire_at_utc",
                table: "activity_deliveries",
                column: "provider_ids_expire_at_utc");

            migrationBuilder.CreateIndex(
                name: "IX_activity_deliveries_state_due_at_utc",
                table: "activity_deliveries",
                columns: new[] { "state", "due_at_utc" });

            migrationBuilder.CreateIndex(
                name: "IX_integration_connections_destination_account_id",
                table: "integration_connections",
                columns: new[] { "destination", "account_id" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "activity_deliveries");

            migrationBuilder.DropTable(
                name: "integration_connections");
        }
    }
}
