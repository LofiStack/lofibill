import type { Kysely } from "kysely";

import { Injectable } from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import type { Database } from "@/database/database.types.js";
import type {
  BillingInterval,
  Plan,
  PlanInsert,
  PlanStatus,
  PlanUpdate,
} from "@/database/types/plan.table.js";

export interface PlanFilter {
  tenantId: string;
  limit: number;
  cursor?: string;
  status: PlanStatus;
  billingInterval?: BillingInterval;
  currency?: string;
}

/** Every query is scoped by `tenant_id`, so one tenant can never reach another's plans. */
@Injectable()
export class PlanRepository {
  constructor(private readonly databaseService: DatabaseService) {}

  insert(
    plan: PlanInsert,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<Plan> {
    return executor.insertInto("plan").values(plan).returningAll().executeTakeFirstOrThrow();
  }

  /** Returns undefined when the plan doesn't exist in this tenant. */
  update(
    tenantId: string,
    id: string,
    changes: PlanUpdate,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<Plan | undefined> {
    return executor
      .updateTable("plan")
      .set(changes)
      .where("tenant_id", "=", tenantId)
      .where("id", "=", id)
      .returningAll()
      .executeTakeFirst();
  }

  findById(
    tenantId: string,
    id: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<Plan | undefined> {
    return executor
      .selectFrom("plan")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("id", "=", id)
      .executeTakeFirst();
  }

  /** Locks the row, so a concurrent edit or archive waits for this transaction. */
  findByIdForUpdate(
    tenantId: string,
    id: string,
    executor: Kysely<Database>
  ): Promise<Plan | undefined> {
    return executor
      .selectFrom("plan")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();
  }

  /** Share-locks the row: an edit or archive waits for this transaction, other readers don't. */
  findByIdForShare(
    tenantId: string,
    id: string,
    executor: Kysely<Database>
  ): Promise<Plan | undefined> {
    return executor
      .selectFrom("plan")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("id", "=", id)
      .forShare()
      .executeTakeFirst();
  }

  /** Ordered by id: UUIDv7 ids sort by creation time, so this is a stable oldest-first order. */
  list({
    tenantId,
    limit,
    cursor,
    status,
    billingInterval,
    currency,
  }: PlanFilter): Promise<Plan[]> {
    let query = this.databaseService.kysely
      .selectFrom("plan")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("status", "=", status)
      .orderBy("id")
      .limit(limit);
    if (billingInterval) query = query.where("billing_interval", "=", billingInterval);
    if (currency) query = query.where("currency", "=", currency);
    if (cursor) query = query.where("id", ">", cursor);
    return query.execute();
  }
}
