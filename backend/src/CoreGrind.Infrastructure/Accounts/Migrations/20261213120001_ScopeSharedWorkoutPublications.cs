using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class ScopeSharedWorkoutPublications : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Rebuild the local index for databases already migrated by the original dev build.
            migrationBuilder.DropIndex(
                name: "IX_shared_workouts_publication_id",
                table: "shared_workouts");

            migrationBuilder.CreateIndex(
                name: "IX_shared_workouts_hub_source_publication_id",
                table: "shared_workouts",
                columns: new[] { "hub_source", "publication_id" },
                unique: true,
                filter: "unpublished_at_utc IS NULL AND hub_source IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_shared_workouts_publication_id",
                table: "shared_workouts",
                column: "publication_id",
                unique: true,
                filter: "unpublished_at_utc IS NULL AND hub_source IS NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_shared_workouts_hub_source_publication_id",
                table: "shared_workouts");

        }
    }
}
