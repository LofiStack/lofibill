import { randomUUID } from "node:crypto";
import { sql } from "kysely";

import type { NestExpressApplication } from "@nestjs/platform-express";

import { DatabaseService } from "@/database/database.service.js";
import { generateApiKey, hashApiKey } from "@/modules/tenant/api-key.js";

/** Starts every tenant name made here, so leftovers of a crashed run get cleaned up. */
const PREFIX = "sdk-e2e-";

// Suites run in parallel against one database, so a suite removes only the tenants it made itself,
// plus leftovers of a crashed run (anything with the prefix older than an hour).
const created: string[] = [];

export const cleanUpTenants = async (db: DatabaseService) => {
  const tenants = db.kysely
    .selectFrom("tenant")
    .select("id")
    .where((eb) =>
      eb.or([
        eb("id", "in", created.length > 0 ? created : [randomUUID()]),
        eb.and([
          eb("name", "like", `${PREFIX}%`),
          eb("created_at", "<", sql<Date>`now() - interval '1 hour'`),
        ]),
      ])
    );
  await db.kysely.deleteFrom("flexprice_sync").where("tenant_id", "in", tenants).execute();
  await db.kysely
    .deleteFrom("subscription_entitlement")
    .where("tenant_id", "in", tenants)
    .execute();
  await db.kysely.deleteFrom("subscription").where("tenant_id", "in", tenants).execute();
  await db.kysely.deleteFrom("plan_feature").where("tenant_id", "in", tenants).execute();
  await db.kysely.deleteFrom("plan").where("tenant_id", "in", tenants).execute();
  await db.kysely.deleteFrom("feature").where("tenant_id", "in", tenants).execute();
  await db.kysely.deleteFrom("account").where("tenant_id", "in", tenants).execute();
  await db.kysely.deleteFrom("tenant").where("id", "in", tenants).execute();
  created.length = 0;
};

/** Inserts a tenant and returns its plain keys, which only their hashes are stored of. */
export async function createTenantWithKey(
  app: NestExpressApplication,
  name: string
): Promise<{ tenantId: string; apiKey: string; sandboxApiKey: string }> {
  const apiKey = generateApiKey();
  const sandboxApiKey = generateApiKey("sandbox");
  const { id } = await app
    .get(DatabaseService)
    .kysely.insertInto("tenant")
    .values({
      name: `${PREFIX}${name}-${randomUUID()}`,
      api_key_hash: hashApiKey(apiKey),
      sandbox_api_key_hash: hashApiKey(sandboxApiKey),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  created.push(id);
  return { tenantId: id, apiKey, sandboxApiKey };
}
