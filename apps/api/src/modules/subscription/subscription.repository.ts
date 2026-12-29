import type { Kysely } from "kysely";

import { Injectable } from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import type { Database } from "@/database/database.types.js";
import type { Subscription, SubscriptionInsert } from "@/database/types/subscription.table.js";
import type { SubscriptionEntitlementInsert } from "@/database/types/subscription-entitlement.table.js";

/** Subscriptions and their entitlements. Every query is scoped by `tenant_id`. */
@Injectable()
export class SubscriptionRepository {
  constructor(private readonly databaseService: DatabaseService) {}

  insert(subscription: SubscriptionInsert, executor: Kysely<Database>): Promise<Subscription> {
    return executor
      .insertInto("subscription")
      .values(subscription)
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  async insertEntitlements(
    rows: SubscriptionEntitlementInsert[],
    executor: Kysely<Database>
  ): Promise<void> {
    if (rows.length === 0) return;
    await executor.insertInto("subscription_entitlement").values(rows).execute();
  }

  findById(tenantId: string, id: string): Promise<Subscription | undefined> {
    return this.databaseService.kysely
      .selectFrom("subscription")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("id", "=", id)
      .executeTakeFirst();
  }

  findByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string,
    executor: Kysely<Database>
  ): Promise<Subscription | undefined> {
    return executor
      .selectFrom("subscription")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("idempotency_key", "=", idempotencyKey)
      .executeTakeFirst();
  }
}
