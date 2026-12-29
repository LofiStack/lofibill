import type { Kysely } from "kysely";

import { Injectable } from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import type { Database } from "@/database/database.types.js";
import type { Feature } from "@/database/types/feature.table.js";
import type { PlanFeature, PlanFeatureInsert } from "@/database/types/plan-feature.table.js";

/** An entitlement with the feature fields needed to read it: its key, name and type. */
export type PlanFeatureWithFeature = PlanFeature & Pick<Feature, "key" | "name" | "type">;

/** Every query is scoped by `tenant_id`. The plan module owns this table. */
@Injectable()
export class PlanFeatureRepository {
  constructor(private readonly databaseService: DatabaseService) {}

  async insertMany(rows: PlanFeatureInsert[], executor: Kysely<Database>): Promise<void> {
    if (rows.length === 0) return;
    await executor.insertInto("plan_feature").values(rows).execute();
  }

  /** Inserts the entitlement, or replaces the terms of the one already there for this plan and feature. */
  upsert(row: PlanFeatureInsert, executor: Kysely<Database>): Promise<PlanFeature> {
    return executor
      .insertInto("plan_feature")
      .values(row)
      .onConflict((conflict) =>
        conflict.columns(["plan_id", "feature_id"]).doUpdateSet({
          is_enabled: row.is_enabled ?? true,
          limit_value: row.limit_value,
          reset_period: row.reset_period,
          enforcement: row.enforcement,
        })
      )
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  /** Returns whether a row was removed. */
  async delete(
    tenantId: string,
    planId: string,
    featureId: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<boolean> {
    const result = await executor
      .deleteFrom("plan_feature")
      .where("tenant_id", "=", tenantId)
      .where("plan_id", "=", planId)
      .where("feature_id", "=", featureId)
      .executeTakeFirst();
    return result.numDeletedRows > 0n;
  }

  /** A plan's entitlements with their feature's key, name and type, ordered by key. */
  listByPlan(
    tenantId: string,
    planId: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<PlanFeatureWithFeature[]> {
    return executor
      .selectFrom("plan_feature")
      .innerJoin("feature", "feature.id", "plan_feature.feature_id")
      .selectAll("plan_feature")
      .select(["feature.key", "feature.name", "feature.type"])
      .where("plan_feature.tenant_id", "=", tenantId)
      .where("plan_feature.plan_id", "=", planId)
      .orderBy("feature.key")
      .execute();
  }

  /** Like `listByPlan`, for a whole page of plans at once. */
  async listByPlans(tenantId: string, planIds: string[]): Promise<PlanFeatureWithFeature[]> {
    if (planIds.length === 0) return [];
    return this.databaseService.kysely
      .selectFrom("plan_feature")
      .innerJoin("feature", "feature.id", "plan_feature.feature_id")
      .selectAll("plan_feature")
      .select(["feature.key", "feature.name", "feature.type"])
      .where("plan_feature.tenant_id", "=", tenantId)
      .where("plan_feature.plan_id", "in", planIds)
      .orderBy("feature.key")
      .execute();
  }

  findOne(
    tenantId: string,
    planId: string,
    featureId: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<PlanFeatureWithFeature | undefined> {
    return executor
      .selectFrom("plan_feature")
      .innerJoin("feature", "feature.id", "plan_feature.feature_id")
      .selectAll("plan_feature")
      .select(["feature.key", "feature.name", "feature.type"])
      .where("plan_feature.tenant_id", "=", tenantId)
      .where("plan_feature.plan_id", "=", planId)
      .where("plan_feature.feature_id", "=", featureId)
      .executeTakeFirst();
  }
}
