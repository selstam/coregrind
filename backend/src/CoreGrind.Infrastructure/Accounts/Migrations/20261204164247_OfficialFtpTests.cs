using System;
using CoreGrind.Core.Workouts;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <inheritdoc />
    public partial class OfficialFtpTests : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "ftp_activity_id",
                table: "measurement_changes",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ftp_method",
                table: "measurement_changes",
                type: "character varying(32)",
                maxLength: 32,
                nullable: true);

            migrationBuilder.AddColumn<double>(
                name: "previous_ftp_watts",
                table: "measurement_changes",
                type: "double precision",
                nullable: true);

            migrationBuilder.AlterColumn<Guid>(
                name: "original_id",
                table: "community_workouts",
                type: "uuid",
                nullable: true,
                oldClrType: typeof(Guid),
                oldType: "uuid");

            migrationBuilder.AddColumn<string>(
                name: "ftp_assessment",
                table: "activities",
                type: "jsonb",
                nullable: true);

            Seed(migrationBuilder, "00000000-0000-4000-8000-0000000f7101", "coregrind-ftp-20-minute-erg-off");
            Seed(migrationBuilder, "00000000-0000-4000-8000-0000000f7102", "coregrind-ftp-20-minute-erg-on");
            Seed(migrationBuilder, "00000000-0000-4000-8000-0000000f7103", "coregrind-ftp-ramp");
        }

        private static void Seed(MigrationBuilder migration, string id, string file)
        {
            using var stream = typeof(OfficialFtpTests).Assembly.GetManifestResourceStream($"FtpTestsV1.{file}.cgw")
                ?? throw new InvalidOperationException($"Missing FTP workout {file}.");
            using var reader = new StreamReader(stream);
            var document = WorkoutJson.Read(reader.ReadToEnd()) ?? throw new InvalidOperationException($"Invalid FTP workout {file}.");
            var duration = WorkoutCompiler.Compile(document).DurationSeconds;
            static string Literal(string value) => "'" + value.Replace("'", "''") + "'";
            migration.Sql($"""
                INSERT INTO community_workouts (id, publication_id, original_id, name, normalized_name, definition, duration_seconds, published_at_utc)
                VALUES ('{id}', '{id}', NULL, {Literal(document.Name!)}, {Literal(WorkoutRules.NormalizeName(document.Name!))},
                    {Literal(WorkoutJson.Write(document))}::jsonb, {duration.ToString(System.Globalization.CultureInfo.InvariantCulture)}, CURRENT_TIMESTAMP)
                ON CONFLICT (id) DO NOTHING;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DELETE FROM community_workouts WHERE original_id IS NULL AND id IN ('00000000-0000-4000-8000-0000000f7101', '00000000-0000-4000-8000-0000000f7102', '00000000-0000-4000-8000-0000000f7103');");
            migrationBuilder.DropColumn(
                name: "ftp_activity_id",
                table: "measurement_changes");

            migrationBuilder.DropColumn(
                name: "ftp_method",
                table: "measurement_changes");

            migrationBuilder.DropColumn(
                name: "previous_ftp_watts",
                table: "measurement_changes");

            migrationBuilder.DropColumn(
                name: "ftp_assessment",
                table: "activities");

            migrationBuilder.AlterColumn<Guid>(
                name: "original_id",
                table: "community_workouts",
                type: "uuid",
                nullable: false,
                defaultValue: new Guid("00000000-0000-0000-0000-000000000000"),
                oldClrType: typeof(Guid),
                oldType: "uuid",
                oldNullable: true);
        }
    }
}
