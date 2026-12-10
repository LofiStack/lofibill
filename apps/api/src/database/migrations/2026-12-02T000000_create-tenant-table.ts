import { type Kysely, sql } from "kysely";

// Migrations are frozen in time: they use Kysely<unknown> and literal values, never the app's
// Database type or constants, so later changes to those can't alter what this migration does.

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("tenant")
    .addColumn("id", "uuid", (col) => col.primaryKey().defaultTo(sql`uuidv7()`))
    .addColumn("name", "text", (col) => col.notNull().unique())
    // SHA-256 (hex) of the tenant's API key. The plain key is shown once at creation and never stored.
    .addColumn("api_key_hash", "text", (col) => col.notNull().unique())
    .addColumn("created_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  // set_updated_at() was created by the user table migration.
  await sql`
    create trigger tenant_set_updated_at before update on tenant
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("tenant").execute(); // also drops its trigger
}
