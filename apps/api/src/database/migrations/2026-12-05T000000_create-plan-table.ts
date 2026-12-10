import { type Kysely, sql } from "kysely";

// Migrations are frozen in time: they use Kysely<unknown> and literal values, never the app's
// Database type or constants, so later changes to those can't alter what this migration does.

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("plan")
    .addColumn("id", "uuid", (col) => col.primaryKey().defaultTo(sql`uuidv7()`))
    .addColumn("tenant_id", "uuid", (col) => col.notNull().references("tenant.id"))
    // A slug the tenant chooses, e.g. `pro-monthly`. Immutable.
    .addColumn("code", "text", (col) => col.notNull())
    .addColumn("name", "text", (col) => col.notNull())
    .addColumn("description", "text")
    // ISO 4217. Immutable.
    .addColumn("currency", "text", (col) => col.notNull())
    // Price per billing cycle in the currency's minor unit (cents). 0 is a free plan.
    .addColumn("amount", "integer", (col) => col.notNull())
    // Not `interval`, which is also a Postgres type name.
    .addColumn("billing_interval", "text", (col) => col.notNull())
    .addColumn("interval_count", "integer", (col) => col.notNull().defaultTo(1))
    .addColumn("trial_days", "integer", (col) => col.notNull().defaultTo(0))
    // Plans are archived, never deleted: subscriptions and usage history will point at them.
    .addColumn("status", "text", (col) => col.notNull().defaultTo("Active"))
    .addColumn("archived_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("plan_tenant_id_code_key", ["tenant_id", "code"])
    // Target of plan_feature's composite foreign key, which keeps a plan and its features in one tenant.
    .addUniqueConstraint("plan_tenant_id_id_key", ["tenant_id", "id"])
    .addCheckConstraint(
      "plan_code_check",
      sql`code ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(code) <= 64`
    )
    .addCheckConstraint("plan_currency_check", sql`currency ~ '^[A-Z]{3}$'`)
    .addCheckConstraint("plan_amount_check", sql`amount >= 0`)
    .addCheckConstraint(
      "plan_billing_interval_check",
      sql`billing_interval in ('day', 'week', 'month', 'year')`
    )
    .addCheckConstraint("plan_interval_count_check", sql`interval_count >= 1`)
    .addCheckConstraint("plan_trial_days_check", sql`trial_days >= 0`)
    .addCheckConstraint("plan_status_check", sql`status in ('Active', 'Archived')`)
    .addCheckConstraint(
      "plan_archived_at_check",
      sql`(status = 'Archived') = (archived_at is not null)`
    )
    .execute();

  await sql`
    create trigger plan_set_updated_at before update on plan
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("plan").execute(); // also drops its trigger
}
