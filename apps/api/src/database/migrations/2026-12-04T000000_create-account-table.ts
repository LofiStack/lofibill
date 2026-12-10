import { type Kysely, sql } from "kysely";

// Migrations are frozen in time: they use Kysely<unknown> and literal values, never the app's
// Database type or constants, so later changes to those can't alter what this migration does.

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("account")
    .addColumn("id", "uuid", (col) => col.primaryKey().defaultTo(sql`uuidv7()`))
    .addColumn("tenant_id", "uuid", (col) => col.notNull().references("tenant.id"))
    .addColumn("name", "text", (col) => col.notNull())
    .addColumn("email", "text", (col) => col.notNull())
    // ISO 4217. Immutable once set.
    .addColumn("currency", "text", (col) => col.notNull())
    .addColumn("country", "text")
    .addColumn("time_zone", "text")
    // Set when the account is closed. Accounts are never deleted: billing history stays.
    .addColumn("closed_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("account_tenant_id_email_key", ["tenant_id", "email"])
    .addCheckConstraint("account_email_lowercase_check", sql`email = lower(email)`)
    .execute();

  await sql`
    create trigger account_set_updated_at before update on account
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("account").execute(); // also drops its trigger
}
