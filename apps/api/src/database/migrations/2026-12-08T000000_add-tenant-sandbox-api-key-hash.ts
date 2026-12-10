import { type Kysely } from "kysely";

// Migrations are frozen in time: they use Kysely<unknown> and literal values, never the app's
// Database type or constants, so later changes to those can't alter what this migration does.

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("tenant")
    // SHA-256 (hex) of the tenant's sandbox API key. Nullable only because tenants created before
    // this migration have none (their plain key was never kept, so none can be made for them here).
    .addColumn("sandbox_api_key_hash", "text", (col) => col.unique())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("tenant").dropColumn("sandbox_api_key_hash").execute();
}
