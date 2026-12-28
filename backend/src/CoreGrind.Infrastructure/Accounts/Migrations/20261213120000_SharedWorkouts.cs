using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CoreGrind.Infrastructure.Accounts.Migrations
{
    /// <summary>
    /// Stores rider publications, official workouts and synced Hub revisions in one shared_workouts table and moves
    /// the rows of hub_workout_revisions into it.
    /// </summary>
    public partial class SharedWorkouts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.RenameTable(name: "community_workouts", newName: "shared_workouts");
            migrationBuilder.Sql("""
                ALTER TABLE shared_workouts RENAME CONSTRAINT "PK_community_workouts" TO "PK_shared_workouts";
                ALTER INDEX "IX_community_workouts_original_id" RENAME TO "IX_shared_workouts_original_id";
                ALTER INDEX "IX_community_workouts_original_id_published_at_utc" RENAME TO "IX_shared_workouts_original_id_published_at_utc";
                ALTER INDEX "IX_community_workouts_publication_id" RENAME TO "IX_shared_workouts_publication_id";
                ALTER TABLE shared_workouts RENAME CONSTRAINT "FK_community_workouts_library_entries_original_id"
                    TO "FK_shared_workouts_library_entries_original_id";
                ALTER TABLE library_entries RENAME CONSTRAINT "FK_library_entries_community_workouts_community_revision_id"
                    TO "FK_library_entries_shared_workouts_community_revision_id";
                """);

            migrationBuilder.AddColumn<string>(name: "author", table: "shared_workouts",
                type: "character varying(160)", maxLength: 160, nullable: true);
            migrationBuilder.AddColumn<string>(name: "content_hash", table: "shared_workouts",
                type: "character varying(71)", maxLength: 71, nullable: true);
            migrationBuilder.AddColumn<string>(name: "hub_entry", table: "shared_workouts", type: "json", nullable: true);
            migrationBuilder.AddColumn<string>(name: "hub_source", table: "shared_workouts",
                type: "character varying(512)", maxLength: 512, nullable: true);
            migrationBuilder.AddColumn<int>(name: "hub_version", table: "shared_workouts", type: "integer", nullable: true);
            migrationBuilder.AddColumn<string>(name: "issue", table: "shared_workouts",
                type: "character varying(256)", maxLength: 256, nullable: true);
            migrationBuilder.AddColumn<DateTimeOffset>(name: "last_attempt_at_utc", table: "shared_workouts",
                type: "timestamp with time zone", nullable: true);
            migrationBuilder.AddColumn<bool>(name: "retracted", table: "shared_workouts", type: "boolean",
                nullable: false, defaultValue: false);

            // Hub workout IDs can repeat across sources in the old cache.
            migrationBuilder.DropIndex(name: "IX_shared_workouts_publication_id", table: "shared_workouts");
            migrationBuilder.CreateIndex(name: "IX_shared_workouts_publication_id", table: "shared_workouts",
                column: "publication_id", unique: true, filter: "unpublished_at_utc IS NULL AND hub_source IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_shared_workouts_hub_source_publication_id_hub_version",
                table: "shared_workouts",
                columns: new[] { "hub_source", "publication_id", "hub_version" },
                unique: true,
                filter: "hub_source IS NOT NULL");

            // Downloaded revisions keep their catalog entry; waiting and retracted ones keep their sync state.
            // Only the newest downloaded, non-retracted revision of each Hub workout stays published (listed).
            migrationBuilder.Sql("""
                INSERT INTO shared_workouts (id, publication_id, original_id, name, normalized_name, definition,
                    duration_seconds, published_at_utc, unpublished_at_utc, hub_source, hub_version, hub_entry, author,
                    content_hash, retracted, last_attempt_at_utc, issue)
                SELECT gen_random_uuid(), r.id, NULL,
                       COALESCE(left(r.entry -> 'definition' ->> 'name', 160), ''),
                       COALESCE(upper(btrim(r.entry -> 'definition' ->> 'name')), ''),
                       COALESCE((r.entry -> 'definition')::jsonb, '{}'::jsonb),
                       COALESCE((r.entry -> 'metrics' ->> 'durationSeconds')::double precision, 0),
                       COALESCE((r.entry ->> 'publishedAt')::timestamptz, 'epoch'::timestamptz),
                       CASE WHEN r.entry IS NOT NULL AND NOT r.retracted AND NOT EXISTS (
                           SELECT 1 FROM hub_workout_revisions AS newer
                           WHERE newer.source = r.source AND newer.id = r.id AND newer.version > r.version
                             AND newer.entry IS NOT NULL AND NOT newer.retracted)
                         THEN NULL ELSE now() END,
                       r.source, r.version, r.entry, r.entry -> 'attribution' ->> 'author', r.content_hash, r.retracted,
                       NULLIF(r.last_attempt_at_utc, 'epoch'::timestamptz), r.issue
                FROM hub_workout_revisions AS r;
                DROP TABLE hub_workout_revisions CASCADE;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Development-phase rollback: Hub revisions are discarded and download again on the next sync.
            migrationBuilder.Sql("""
                DELETE FROM shared_workouts WHERE hub_source IS NOT NULL;
                CREATE TABLE hub_workout_revisions (
                    source character varying(512) NOT NULL,
                    id uuid NOT NULL,
                    version integer NOT NULL,
                    retracted boolean NOT NULL,
                    content_hash character varying(71),
                    entry json,
                    last_attempt_at_utc timestamp with time zone NOT NULL DEFAULT 'epoch',
                    issue character varying(256),
                    CONSTRAINT "PK_hub_workout_revisions" PRIMARY KEY (source, id, version));
                DELETE FROM hub_plan_workouts;
                UPDATE hub_plan_revisions SET entry = NULL, content_hash = NULL, required_workout_count = 0;
                UPDATE hub_sync_cursors SET sequence = 0;
                ALTER TABLE hub_plan_workouts ADD CONSTRAINT "FK_hub_plan_workouts_hub_workout_revisions_source_workout_id_~"
                    FOREIGN KEY (source, workout_id, workout_version)
                    REFERENCES hub_workout_revisions (source, id, version) ON DELETE RESTRICT;
                """);
            migrationBuilder.DropIndex(name: "IX_shared_workouts_hub_source_publication_id_hub_version", table: "shared_workouts");
            migrationBuilder.DropIndex(name: "IX_shared_workouts_publication_id", table: "shared_workouts");
            migrationBuilder.CreateIndex(name: "IX_shared_workouts_publication_id", table: "shared_workouts",
                column: "publication_id", unique: true, filter: "unpublished_at_utc IS NULL");
            foreach (var column in new[] { "author", "content_hash", "hub_entry", "hub_source", "hub_version", "issue",
                "last_attempt_at_utc", "retracted" })
                migrationBuilder.DropColumn(name: column, table: "shared_workouts");
            migrationBuilder.Sql("""
                ALTER TABLE library_entries RENAME CONSTRAINT "FK_library_entries_shared_workouts_community_revision_id"
                    TO "FK_library_entries_community_workouts_community_revision_id";
                ALTER TABLE shared_workouts RENAME CONSTRAINT "FK_shared_workouts_library_entries_original_id"
                    TO "FK_community_workouts_library_entries_original_id";
                ALTER INDEX "IX_shared_workouts_publication_id" RENAME TO "IX_community_workouts_publication_id";
                ALTER INDEX "IX_shared_workouts_original_id_published_at_utc" RENAME TO "IX_community_workouts_original_id_published_at_utc";
                ALTER INDEX "IX_shared_workouts_original_id" RENAME TO "IX_community_workouts_original_id";
                ALTER TABLE shared_workouts RENAME CONSTRAINT "PK_shared_workouts" TO "PK_community_workouts";
                """);
            migrationBuilder.RenameTable(name: "shared_workouts", newName: "community_workouts");
        }
    }
}
