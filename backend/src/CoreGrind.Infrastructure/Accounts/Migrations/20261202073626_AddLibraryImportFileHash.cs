using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddLibraryImportFileHash : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "import_file_hash",
                table: "library_entries",
                type: "character varying(64)",
                maxLength: 64,
                nullable: true,
                collation: "C");

            migrationBuilder.CreateIndex(
                name: "IX_library_entries_user_id_import_file_hash",
                table: "library_entries",
                columns: new[] { "user_id", "import_file_hash" },
                unique: true,
                filter: "import_file_hash IS NOT NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_library_entries_user_id_import_file_hash",
                table: "library_entries");

            migrationBuilder.DropColumn(
                name: "import_file_hash",
                table: "library_entries");
        }
    }
}
