import type { Kysely } from "kysely";

// Target of subscription's composite foreign key, which keeps a subscription and its account in one
// tenant.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("account")
    .addUniqueConstraint("account_tenant_id_id_key", ["tenant_id", "id"])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("account").dropConstraint("account_tenant_id_id_key").execute();
}
