using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class RequireEmailConfirmationForNewAccounts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "email_confirmation_required",
                table: "AspNetUsers",
                type: "boolean",
                nullable: false,
                defaultValue: false);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "email_confirmation_required",
                table: "AspNetUsers");
        }
    }
}
