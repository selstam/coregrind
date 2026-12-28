using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddFriendRequests : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "friend_requests",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    first_user_id = table.Column<string>(type: "text", nullable: false),
                    second_user_id = table.Column<string>(type: "text", nullable: false),
                    requested_by_first = table.Column<bool>(type: "boolean", nullable: false),
                    accepted = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_friend_requests", x => x.id);
                    table.CheckConstraint("ck_friend_requests_ordered_pair", "first_user_id COLLATE \"C\" < second_user_id COLLATE \"C\"");
                    table.ForeignKey(
                        name: "FK_friend_requests_rider_profiles_first_user_id",
                        column: x => x.first_user_id,
                        principalTable: "rider_profiles",
                        principalColumn: "user_id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_friend_requests_rider_profiles_second_user_id",
                        column: x => x.second_user_id,
                        principalTable: "rider_profiles",
                        principalColumn: "user_id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_friend_requests_first_user_id_second_user_id",
                table: "friend_requests",
                columns: new[] { "first_user_id", "second_user_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_friend_requests_second_user_id",
                table: "friend_requests",
                column: "second_user_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "friend_requests");
        }
    }
}
