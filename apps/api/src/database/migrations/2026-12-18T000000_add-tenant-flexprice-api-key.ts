import { type Kysely } from "kysely";

// Migrations are frozen in time: they use Kysely<unknown> and literal values, never the app's
// Database type or constants, so later changes to those can't alter what this migration does.

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("tenant")
    // AES-256-GCM token of the tenant's Flexprice API key. Null until one is set.
    .addColumn("flexprice_api_key_encrypted", "text")
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("tenant").dropColumn("flexprice_api_key_encrypted").execute();
}
