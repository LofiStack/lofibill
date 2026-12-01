import { type Kysely, sql } from "kysely";

// Migrations are frozen in time: they use Kysely<unknown> and literal values, never the app's
// Database type or constants, so later changes to those can't alter what this migration does.

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("user")
    // uuidv7() is built into Postgres 18+: time-ordered, so inserts stay index-friendly.
    .addColumn("id", "uuid", (col) => col.primaryKey().defaultTo(sql`uuidv7()`))
    .addColumn("name", "text", (col) => col.notNull())
    .addColumn("email", "text", (col) => col.notNull().unique())
    .addColumn("password", "text", (col) => col.notNull())
    .addColumn("role", "text", (col) => col.notNull().defaultTo("Viewer"))
    .addColumn("email_verified", "boolean", (col) => col.notNull().defaultTo(false))
    .addColumn("status", "text", (col) => col.notNull().defaultTo("Active"))
    .addColumn("created_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint("user_role_check", sql`role in ('SuperAdmin', 'Admin', 'Viewer')`)
    .addCheckConstraint("user_status_check", sql`status in ('Active', 'Suspended')`)
    // The app lowercases emails at the edge; this rejects any that slip through, so the plain
    // unique constraint is enough to make uniqueness case-insensitive.
    .addCheckConstraint("user_email_lowercase_check", sql`email = lower(email)`)
    .execute();

  // The database owns updated_at, so no code path can forget to bump it.
  await sql`
    create function set_updated_at() returns trigger language plpgsql as $$
    begin
      new.updated_at = now();
      return new;
    end;
    $$
  `.execute(db);
  await sql`
    create trigger user_set_updated_at before update on "user"
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("user").execute(); // also drops its trigger
  await sql`drop function set_updated_at()`.execute(db);
}
