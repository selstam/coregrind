using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddRideCheers : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ride_cheers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<string>(type: "text", nullable: false),
                    started_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    total = table.Column<int>(type: "integer", nullable: false),
                    ended = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ride_cheers", x => new { x.owner_id, x.id });
                    table.ForeignKey(
                        name: "FK_ride_cheers_AspNetUsers_owner_id",
                        column: x => x.owner_id,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "ride_cheer_requests",
                columns: table => new
                {
                    ride_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<string>(type: "text", nullable: false),
                    viewer_id = table.Column<string>(type: "text", nullable: false),
                    request_id = table.Column<Guid>(type: "uuid", nullable: false),
                    accepted_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ride_cheer_requests", x => new { x.owner_id, x.ride_id, x.viewer_id, x.request_id });
                    table.ForeignKey(
                        name: "FK_ride_cheer_requests_AspNetUsers_viewer_id",
                        column: x => x.viewer_id,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ride_cheer_requests_ride_cheers_owner_id_ride_id",
                        columns: x => new { x.owner_id, x.ride_id },
                        principalTable: "ride_cheers",
                        principalColumns: new[] { "owner_id", "id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ride_cheer_requests_owner_id_ride_id_viewer_id_accepted_at_~",
                table: "ride_cheer_requests",
                columns: new[] { "owner_id", "ride_id", "viewer_id", "accepted_at_utc" });

            migrationBuilder.CreateIndex(
                name: "IX_ride_cheer_requests_viewer_id",
                table: "ride_cheer_requests",
                column: "viewer_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "ride_cheer_requests");

            migrationBuilder.DropTable(
                name: "ride_cheers");
        }
    }
}
