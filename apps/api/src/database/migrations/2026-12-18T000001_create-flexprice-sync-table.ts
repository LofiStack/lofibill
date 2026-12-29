import { type Kysely, sql } from "kysely";

// Migrations are frozen in time: they use Kysely<unknown> and literal values, never the app's
// Database type or constants, so later changes to those can't alter what this migration does.

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("flexprice_sync")
    .addColumn("id", "uuid", (col) => col.primaryKey().defaultTo(sql`uuidv7()`))
    .addColumn("tenant_id", "uuid", (col) => col.notNull().references("tenant.id"))
    .addColumn("entity_type", "text", (col) => col.notNull())
    // No foreign key: it points at an account, a feature or a plan depending on entity_type.
    .addColumn("entity_id", "uuid", (col) => col.notNull())
    .addColumn("flexprice_id", "text")
    .addColumn("status", "text", (col) => col.notNull().defaultTo("pending"))
    .addColumn("version", "integer", (col) => col.notNull().defaultTo(1))
    .addColumn("synced_version", "integer", (col) => col.notNull().defaultTo(0))
    .addColumn("attempts", "integer", (col) => col.notNull().defaultTo(0))
    .addColumn("last_error", "text")
    .addColumn("next_attempt_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn("locked_until", "timestamptz")
    // Flexprice sub-ids, such as the price and entitlement ids.
    .addColumn("meta", "jsonb", (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn("synced_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("flexprice_sync_entity_type_entity_id_key", ["entity_type", "entity_id"])
    .addCheckConstraint(
      "flexprice_sync_entity_type_check",
      sql`entity_type in ('account', 'feature', 'plan')`
    )
    .addCheckConstraint(
      "flexprice_sync_status_check",
      sql`status in ('pending', 'synced', 'failed')`
    )
    .execute();

  // The worker's sweep: pending rows by when they are due.
  await db.schema
    .createIndex("flexprice_sync_status_next_attempt_at_idx")
    .on("flexprice_sync")
    .columns(["status", "next_attempt_at"])
    .execute();

  await sql`
    create trigger flexprice_sync_set_updated_at before update on flexprice_sync
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("flexprice_sync").execute(); // also drops its index and trigger
}
