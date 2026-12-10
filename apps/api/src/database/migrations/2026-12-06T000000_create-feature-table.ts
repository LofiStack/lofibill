import { type Kysely, sql } from "kysely";

// Migrations are frozen in time: they use Kysely<unknown> and literal values, never the app's
// Database type or constants, so later changes to those can't alter what this migration does.

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("feature")
    .addColumn("id", "uuid", (col) => col.primaryKey().defaultTo(sql`uuidv7()`))
    .addColumn("tenant_id", "uuid", (col) => col.notNull().references("tenant.id"))
    // What the guard and usage events refer to, e.g. `api_calls`. Immutable.
    .addColumn("key", "text", (col) => col.notNull())
    .addColumn("name", "text", (col) => col.notNull())
    .addColumn("description", "text")
    // Immutable: changing it would change the meaning of every limit set on it.
    .addColumn("type", "text", (col) => col.notNull())
    // Display only (`request`, `seat`, `GB`).
    .addColumn("unit", "text")
    // Features are archived, never deleted: usage history will point at them.
    .addColumn("status", "text", (col) => col.notNull().defaultTo("Active"))
    .addColumn("archived_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("feature_tenant_id_key_key", ["tenant_id", "key"])
    // Target of plan_feature's composite foreign key, which keeps a plan and its features in one tenant.
    .addUniqueConstraint("feature_tenant_id_id_key", ["tenant_id", "id"])
    .addCheckConstraint(
      "feature_key_check",
      sql`key ~ '^[a-z][a-z0-9_]*$' and char_length(key) <= 64`
    )
    .addCheckConstraint("feature_type_check", sql`type in ('flag', 'quota', 'capacity')`)
    .addCheckConstraint("feature_unit_check", sql`type <> 'flag' or unit is null`)
    .addCheckConstraint("feature_status_check", sql`status in ('Active', 'Archived')`)
    .addCheckConstraint(
      "feature_archived_at_check",
      sql`(status = 'Archived') = (archived_at is not null)`
    )
    .execute();

  await sql`
    create trigger feature_set_updated_at before update on feature
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("feature").execute(); // also drops its trigger
}
