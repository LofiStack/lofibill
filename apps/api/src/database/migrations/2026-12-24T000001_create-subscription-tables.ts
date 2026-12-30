import { type Kysely, sql } from "kysely";

// Migrations are frozen in time: they use Kysely<unknown> and literal values, never the app's
// Database type or constants, so later changes to those can't alter what this migration does.

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("subscription")
    .addColumn("id", "uuid", (col) => col.primaryKey().defaultTo(sql`uuidv7()`))
    .addColumn("tenant_id", "uuid", (col) => col.notNull().references("tenant.id"))
    .addColumn("account_id", "uuid", (col) => col.notNull())
    .addColumn("plan_id", "uuid", (col) => col.notNull())
    // The plan's price terms as they were when the subscription started.
    .addColumn("currency", "text", (col) => col.notNull())
    .addColumn("amount", "integer", (col) => col.notNull())
    .addColumn("billing_interval", "text", (col) => col.notNull())
    .addColumn("interval_count", "integer", (col) => col.notNull())
    .addColumn("trial_days", "integer", (col) => col.notNull())
    .addColumn("started_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn("trial_ends_at", "timestamptz")
    .addColumn("canceled_at", "timestamptz")
    .addColumn("idempotency_key", "text", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    // Target of subscription_entitlement's composite foreign key.
    .addUniqueConstraint("subscription_tenant_id_id_key", ["tenant_id", "id"])
    .addUniqueConstraint("subscription_tenant_id_idempotency_key_key", [
      "tenant_id",
      "idempotency_key",
    ])
    .addForeignKeyConstraint("subscription_account_fkey", ["tenant_id", "account_id"], "account", [
      "tenant_id",
      "id",
    ])
    .addForeignKeyConstraint("subscription_plan_fkey", ["tenant_id", "plan_id"], "plan", [
      "tenant_id",
      "id",
    ])
    .addCheckConstraint("subscription_currency_check", sql`currency ~ '^[A-Z]{3}$'`)
    .addCheckConstraint("subscription_amount_check", sql`amount >= 0`)
    .addCheckConstraint(
      "subscription_billing_interval_check",
      sql`billing_interval in ('day', 'week', 'month', 'year')`
    )
    .addCheckConstraint("subscription_interval_count_check", sql`interval_count >= 1`)
    .addCheckConstraint("subscription_trial_days_check", sql`trial_days >= 0`)
    .execute();

  // One live subscription per account.
  await db.schema
    .createIndex("subscription_account_id_live_key")
    .on("subscription")
    .column("account_id")
    .unique()
    .where(sql.ref("canceled_at"), "is", null)
    .execute();

  await db.schema
    .createTable("subscription_entitlement")
    .addColumn("id", "uuid", (col) => col.primaryKey().defaultTo(sql`uuidv7()`))
    .addColumn("tenant_id", "uuid", (col) => col.notNull())
    .addColumn("subscription_id", "uuid", (col) => col.notNull())
    .addColumn("feature_id", "uuid", (col) => col.notNull())
    .addColumn("is_enabled", "boolean", (col) => col.notNull().defaultTo(true))
    // Null means unlimited.
    .addColumn("limit_value", "bigint")
    .addColumn("reset_period", "text", (col) => col.notNull())
    // Null for flags.
    .addColumn("enforcement", "text")
    .addColumn("created_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("subscription_entitlement_subscription_id_feature_id_key", [
      "subscription_id",
      "feature_id",
    ])
    .addForeignKeyConstraint(
      "subscription_entitlement_subscription_fkey",
      ["tenant_id", "subscription_id"],
      "subscription",
      ["tenant_id", "id"]
    )
    .addForeignKeyConstraint(
      "subscription_entitlement_feature_fkey",
      ["tenant_id", "feature_id"],
      "feature",
      ["tenant_id", "id"]
    )
    .addCheckConstraint("subscription_entitlement_limit_value_check", sql`limit_value >= 0`)
    .addCheckConstraint(
      "subscription_entitlement_reset_period_check",
      sql`reset_period in ('none', 'day', 'week', 'month', 'year', 'billing_cycle')`
    )
    .addCheckConstraint(
      "subscription_entitlement_enforcement_check",
      sql`enforcement in ('hard', 'soft')`
    )
    .execute();

  await sql`
    create trigger subscription_set_updated_at before update on subscription
    for each row execute function set_updated_at()
  `.execute(db);
  await sql`
    create trigger subscription_entitlement_set_updated_at before update on subscription_entitlement
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Dropping a table also drops its indexes and triggers.
  await db.schema.dropTable("subscription_entitlement").execute();
  await db.schema.dropTable("subscription").execute();
}
