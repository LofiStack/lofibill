import { type Kysely } from "kysely";

// Migrations are frozen in time: they use Kysely<unknown> and literal values, never the app's
// Database type or constants, so later changes to those can't alter what this migration does.

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("tenant")
    // Kill Bill's own id for the tenant, which it generates and never lets us choose. Nullable only
    // because the row is inserted before Kill Bill is called; the same transaction fills it in, so a
    // committed tenant always has one. Tenants created before this migration stay null.
    .addColumn("kill_bill_tenant_id", "uuid", (col) => col.unique())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("tenant").dropColumn("kill_bill_tenant_id").execute();
}
