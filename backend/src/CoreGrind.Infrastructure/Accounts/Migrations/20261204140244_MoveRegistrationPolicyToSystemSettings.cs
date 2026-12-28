using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class MoveRegistrationPolicyToSystemSettings : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "system_settings",
                columns: table => new
                {
                    key = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    value = table.Column<string>(type: "jsonb", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_system_settings", x => x.key);
                    table.CheckConstraint("ck_system_settings_open_registration_boolean", "key <> 'accounts.openRegistration' OR jsonb_typeof(value) = 'boolean'");
                });

            migrationBuilder.Sql("""
                LOCK TABLE registration_policy IN ACCESS EXCLUSIVE MODE;
                INSERT INTO system_settings (key, value)
                VALUES ('accounts.openRegistration',
                    (SELECT to_jsonb(open_registration) FROM registration_policy WHERE id = 1));
                """);

            migrationBuilder.DropTable(
                name: "registration_policy");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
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

            migrationBuilder.Sql("""
                LOCK TABLE system_settings IN ACCESS EXCLUSIVE MODE;
                INSERT INTO registration_policy (id, open_registration)
                VALUES (1, (SELECT value::boolean FROM system_settings WHERE key = 'accounts.openRegistration'));
                """);

            migrationBuilder.DropTable(
                name: "system_settings");
        }
    }
}
