using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class AddInstanceName : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.InsertData(
                table: "system_settings",
                columns: new[] { "key", "value" },
                values: new object[] { "instance.name", null });

            migrationBuilder.AddCheckConstraint(
                name: "ck_system_settings_instance_name",
                table: "system_settings",
                sql: "key <> 'instance.name' OR (jsonb_typeof(value) = 'string' AND char_length(trim(value #>> '{}')) BETWEEN 1 AND 80 AND (value #>> '{}') !~ '[[:cntrl:]]')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_system_settings_instance_name",
                table: "system_settings");

            migrationBuilder.DeleteData(
                table: "system_settings",
                keyColumn: "key",
                keyValue: "instance.name");
        }
    }
}
