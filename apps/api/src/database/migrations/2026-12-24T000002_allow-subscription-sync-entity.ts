import { type Kysely, sql } from "kysely";

// Migrations are frozen in time: they use Kysely<unknown> and literal values, never the app's
// Database type or constants, so later changes to those can't alter what this migration does.

const CONSTRAINT = "flexprice_sync_entity_type_check";

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table flexprice_sync drop constraint ${sql.id(CONSTRAINT)}`.execute(db);
  await sql`alter table flexprice_sync add constraint ${sql.id(CONSTRAINT)}
    check (entity_type in ('account', 'feature', 'plan', 'subscription', 'tenant'))`.execute(db);
}

// Never run this where subscriptions exist: it deletes their sync rows and nothing recreates them
// (`backfillTenant` skips subscriptions), so any not yet in Flexprice would never be billed.
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`delete from flexprice_sync where entity_type = 'subscription'`.execute(db);
  await sql`alter table flexprice_sync drop constraint ${sql.id(CONSTRAINT)}`.execute(db);
  await sql`alter table flexprice_sync add constraint ${sql.id(CONSTRAINT)}
    check (entity_type in ('account', 'feature', 'plan', 'tenant'))`.execute(db);
}
