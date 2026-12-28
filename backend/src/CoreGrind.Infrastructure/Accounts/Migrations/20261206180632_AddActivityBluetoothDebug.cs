using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddActivityBluetoothDebug : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "bluetooth_debug_enabled",
                table: "rider_profiles",
                type: "boolean",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "activity_bluetooth_debug_batches",
                columns: table => new
                {
                    user_id = table.Column<string>(type: "text", nullable: false),
                    activity_id = table.Column<Guid>(type: "uuid", nullable: false),
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    events = table.Column<string>(type: "jsonb", nullable: false),
                    received_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_activity_bluetooth_debug_batches", x => new { x.user_id, x.activity_id, x.id });
                    table.ForeignKey(
                        name: "FK_activity_bluetooth_debug_batches_AspNetUsers_user_id",
                        column: x => x.user_id,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "activity_bluetooth_debug_batches");

            migrationBuilder.DropColumn(
                name: "bluetooth_debug_enabled",
                table: "rider_profiles");
        }
    }
}
