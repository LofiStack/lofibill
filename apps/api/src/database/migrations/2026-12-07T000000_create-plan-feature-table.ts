import { type Kysely, sql } from "kysely";

// Migrations are frozen in time: they use Kysely<unknown> and literal values, never the app's
// Database type or constants, so later changes to those can't alter what this migration does.

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("plan_feature")
    .addColumn("id", "uuid", (col) => col.primaryKey().defaultTo(sql`uuidv7()`))
    // Copied from the plan and the feature, so the two composite foreign keys below force all three
    // to be the same tenant: a plan can never grant another tenant's feature.
    .addColumn("tenant_id", "uuid", (col) => col.notNull())
    .addColumn("plan_id", "uuid", (col) => col.notNull())
    .addColumn("feature_id", "uuid", (col) => col.notNull())
    // False lists the feature as visibly "not included", for pricing pages.
    .addColumn("is_enabled", "boolean", (col) => col.notNull().defaultTo(true))
    // Null means unlimited.
    .addColumn("limit_value", "bigint")
    .addColumn("reset_period", "text", (col) => col.notNull())
    // Null for flags, which have no limit to reach.
    .addColumn("enforcement", "text")
    .addColumn("created_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("plan_feature_plan_id_feature_id_key", ["plan_id", "feature_id"])
    .addForeignKeyConstraint("plan_feature_plan_fkey", ["tenant_id", "plan_id"], "plan", [
      "tenant_id",
      "id",
    ])
    .addForeignKeyConstraint("plan_feature_feature_fkey", ["tenant_id", "feature_id"], "feature", [
      "tenant_id",
      "id",
    ])
    // Which values fit depends on the feature's type, which lives in another table, so the service
    // checks that matrix. The database checks what it can see in the row.
    .addCheckConstraint("plan_feature_limit_value_check", sql`limit_value >= 0`)
    .addCheckConstraint(
      "plan_feature_reset_period_check",
      sql`reset_period in ('none', 'day', 'week', 'month', 'year', 'billing_cycle')`
    )
    .addCheckConstraint("plan_feature_enforcement_check", sql`enforcement in ('hard', 'soft')`)
    .execute();

  await sql`
    create trigger plan_feature_set_updated_at before update on plan_feature
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("plan_feature").execute(); // also drops its trigger
}
