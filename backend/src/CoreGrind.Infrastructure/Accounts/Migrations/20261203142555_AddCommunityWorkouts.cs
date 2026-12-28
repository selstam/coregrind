using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddCommunityWorkouts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "community_revision_id",
                table: "library_entries",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "community_workouts",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    publication_id = table.Column<Guid>(type: "uuid", nullable: false),
                    original_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(160)", maxLength: 160, nullable: false),
                    normalized_name = table.Column<string>(type: "character varying(640)", maxLength: 640, nullable: false, collation: "C"),
                    definition = table.Column<string>(type: "jsonb", nullable: false),
                    duration_seconds = table.Column<double>(type: "double precision", nullable: false),
                    published_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    unpublished_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_community_workouts", x => x.id);
                    table.ForeignKey(
                        name: "FK_community_workouts_library_entries_original_id",
                        column: x => x.original_id,
                        principalTable: "library_entries",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_library_entries_community_revision_id",
                table: "library_entries",
                column: "community_revision_id");

            migrationBuilder.CreateIndex(
                name: "IX_library_entries_user_id_community_revision_id",
                table: "library_entries",
                columns: new[] { "user_id", "community_revision_id" },
                unique: true,
                filter: "deleted_at_utc IS NULL AND community_revision_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_community_workouts_original_id",
                table: "community_workouts",
                column: "original_id",
                unique: true,
                filter: "unpublished_at_utc IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_community_workouts_original_id_published_at_utc",
                table: "community_workouts",
                columns: new[] { "original_id", "published_at_utc" });

            migrationBuilder.CreateIndex(
                name: "IX_community_workouts_publication_id",
                table: "community_workouts",
                column: "publication_id",
                unique: true,
                filter: "unpublished_at_utc IS NULL");

            migrationBuilder.AddForeignKey(
                name: "FK_library_entries_community_workouts_community_revision_id",
                table: "library_entries",
                column: "community_revision_id",
                principalTable: "community_workouts",
                principalColumn: "id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_library_entries_community_workouts_community_revision_id",
                table: "library_entries");

            migrationBuilder.DropTable(
                name: "community_workouts");

            migrationBuilder.DropIndex(
                name: "IX_library_entries_community_revision_id",
                table: "library_entries");

            migrationBuilder.DropIndex(
                name: "IX_library_entries_user_id_community_revision_id",
                table: "library_entries");

            migrationBuilder.DropColumn(
                name: "community_revision_id",
                table: "library_entries");
        }
    }
}
