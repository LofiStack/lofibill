import type { Kysely } from "kysely";

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import type { Database } from "@/database/database.types.js";
import { isUniqueViolation } from "@/database/errors.js";
import type { Feature } from "@/database/types/feature.table.js";
import type { Plan, PlanStatus } from "@/database/types/plan.table.js";
import { FeatureService } from "@/modules/feature/feature.service.js";
import { FlexpriceSyncService } from "@/modules/flexprice-sync/flexprice-sync.service.js";
import { TenantService } from "@/modules/tenant/tenant.service.js";

import { type Entitlement, validateEntitlementTerms } from "./entitlement.js";
import {
  type CatalogPlanList,
  type CreatePlan,
  type EntitlementTermsInput,
  type ListCatalogPlans,
  type ListPlansQuery,
  type PlanDetailResponse,
  type PlanEntitlementResponse,
  type PlanListResponse,
  toCatalogPlan,
  toPlanDetailResponse,
  toPlanEntitlementResponse,
  toPlanResponse,
  type UpdatePlan,
} from "./plan.dto.js";
import { PlanRepository } from "./plan.repository.js";
import { PlanFeatureRepository, type PlanFeatureWithFeature } from "./plan-feature.repository.js";

const CODE_CONSTRAINT = "plan_tenant_id_code_key";

/**
 * A tenant's pricing plans and what each one grants. Plans are archived, never deleted, and an
 * archived plan can't be edited. An active plan is freely editable: a subscription copies its terms
 * when it starts, so an edit only reaches later ones.
 */
@Injectable()
export class PlanService {
  constructor(
    private readonly planRepository: PlanRepository,
    private readonly planFeatureRepository: PlanFeatureRepository,
    private readonly featureService: FeatureService,
    private readonly tenantService: TenantService,
    private readonly flexpriceSync: FlexpriceSyncService,
    private readonly databaseService: DatabaseService
  ) {}

  /** Creates the plan and its entitlements in one transaction: all of it is saved, or none. */
  async create(tenantId: string, input: CreatePlan): Promise<PlanDetailResponse> {
    // An unknown tenant would otherwise surface as a foreign key violation, a 500.
    await this.tenantService.findOne(tenantId);
    const { features: entitlements, ...fields } = input;
    try {
      const { detail, sync } = await this.databaseService.withTransaction(async (trx) => {
        const features = await this.featuresToGrant(
          tenantId,
          entitlements.map((e) => e.feature_id),
          trx
        );
        for (const entitlement of entitlements) {
          const feature = features.get(entitlement.feature_id);
          // featuresToGrant has already rejected unknown ids.
          if (feature) this.assertValidTerms(feature, entitlement);
        }

        const plan = await this.planRepository.insert(
          {
            ...fields,
            tenant_id: tenantId,
            description: fields.description ?? null,
            archived_at: null,
          },
          trx
        );
        await this.planFeatureRepository.insertMany(
          entitlements.map((entitlement) => ({
            ...entitlement,
            tenant_id: tenantId,
            plan_id: plan.id,
          })),
          trx
        );
        const rows = await this.planFeatureRepository.listByPlan(tenantId, plan.id, trx);
        return {
          detail: toPlanDetailResponse(plan, rows),
          sync: await this.flexpriceSync.markDirty(tenantId, "plan", plan.id, trx),
        };
      });
      await this.flexpriceSync.dispatch(sync);
      return detail;
    } catch (error) {
      if (isUniqueViolation(error, CODE_CONSTRAINT)) {
        throw new ConflictException(`A plan with code "${input.code}" already exists`);
      }
      throw error;
    }
  }

  async findOne(tenantId: string, id: string): Promise<PlanDetailResponse> {
    const plan = await this.planRepository.findById(tenantId, id);
    if (!plan) throw new NotFoundException("Plan not found");
    const rows = await this.planFeatureRepository.listByPlan(tenantId, id);
    return toPlanDetailResponse(plan, rows);
  }

  async list({
    limit,
    tenantId,
    billing_interval: billingInterval,
    ...filter
  }: ListPlansQuery & { tenantId: string }): Promise<PlanListResponse> {
    await this.tenantService.findOne(tenantId);
    // One extra row tells us whether another page exists without a second count query.
    const rows = await this.planRepository.list({
      ...filter,
      billingInterval,
      tenantId,
      limit: limit + 1,
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page.map(toPlanResponse),
      next_cursor: rows.length > limit && last ? last.id : null,
    };
  }

  /** The active plans with their entitlements, as the tenant's own app reads them. */
  async listCatalog(
    tenantId: string,
    { limit, cursor }: ListCatalogPlans
  ): Promise<CatalogPlanList> {
    const rows = await this.planRepository.list({
      tenantId,
      status: "Active",
      limit: limit + 1,
      cursor,
    });
    const page = rows.slice(0, limit);
    const entitlements = await this.planFeatureRepository.listByPlans(
      tenantId,
      page.map((plan) => plan.id)
    );
    const last = page.at(-1);
    return {
      data: page.map((plan) =>
        toCatalogPlan(
          plan,
          entitlements.filter((row) => row.plan_id === plan.id)
        )
      ),
      next_cursor: rows.length > limit && last ? last.id : null,
    };
  }

  async update(tenantId: string, id: string, changes: UpdatePlan): Promise<PlanDetailResponse> {
    const { detail, sync } = await this.databaseService.withTransaction(async (trx) => {
      await this.lockEditablePlan(tenantId, id, trx);
      const plan = await this.planRepository.update(tenantId, id, changes, trx);
      if (!plan) throw new NotFoundException("Plan not found");
      const rows = await this.planFeatureRepository.listByPlan(tenantId, id, trx);
      return {
        detail: toPlanDetailResponse(plan, rows),
        // Every field UpdatePlan allows (name, description and the price terms) reaches Flexprice.
        sync: await this.flexpriceSync.markDirty(tenantId, "plan", id, trx),
      };
    });
    await this.flexpriceSync.dispatch(sync);
    return detail;
  }

  /** An archived plan can't take new subscriptions or be edited. Idempotent. */
  archive(tenantId: string, id: string): Promise<PlanDetailResponse> {
    return this.setStatus(tenantId, id, "Archived");
  }

  unarchive(tenantId: string, id: string): Promise<PlanDetailResponse> {
    return this.setStatus(tenantId, id, "Active");
  }

  /**
   * Grants a feature to the plan, or replaces the terms it is granted with. The terms must fit the
   * feature's type (400), and neither the plan nor the feature may be archived (409).
   */
  async upsertEntitlement(
    tenantId: string,
    planId: string,
    featureId: string,
    terms: EntitlementTermsInput
  ): Promise<PlanEntitlementResponse> {
    const { entitlement, sync } = await this.databaseService.withTransaction(async (trx) => {
      await this.lockEditablePlan(tenantId, planId, trx);
      const [feature] = await this.featureService.findForGrant(tenantId, [featureId], trx);
      if (!feature) throw new NotFoundException("Feature not found");
      if (feature.status === "Archived") {
        throw new ConflictException(`Feature "${feature.key}" is archived`);
      }
      this.assertValidTerms(feature, terms);

      const row = await this.planFeatureRepository.upsert(
        { ...terms, tenant_id: tenantId, plan_id: planId, feature_id: featureId },
        trx
      );
      return {
        entitlement: toPlanEntitlementResponse({
          ...row,
          key: feature.key,
          name: feature.name,
          type: feature.type,
        }),
        sync: await this.flexpriceSync.markDirty(tenantId, "plan", planId, trx),
      };
    });
    await this.flexpriceSync.dispatch(sync);
    return entitlement;
  }

  /** Removes the entitlement, so the plan no longer includes the feature. Idempotent. */
  async removeEntitlement(tenantId: string, planId: string, featureId: string): Promise<void> {
    const sync = await this.databaseService.withTransaction(async (trx) => {
      await this.lockEditablePlan(tenantId, planId, trx);
      const removed = await this.planFeatureRepository.delete(tenantId, planId, featureId, trx);
      if (removed) return this.flexpriceSync.markDirty(tenantId, "plan", planId, trx);
      if (!(await this.featureService.exists(tenantId, featureId))) {
        throw new NotFoundException("Feature not found");
      }
      return undefined;
    });
    // Nothing removed, nothing for Flexprice to learn.
    if (sync) await this.flexpriceSync.dispatch(sync);
  }

  /**
   * The plan's entitlements keyed by feature key: what the future check endpoint reads. Default
   * deny: a key missing from the result is not included.
   */
  async getEntitlements(tenantId: string, planId: string): Promise<Record<string, Entitlement>> {
    const plan = await this.planRepository.findById(tenantId, planId);
    if (!plan) throw new NotFoundException("Plan not found");
    const rows = await this.planFeatureRepository.listByPlan(tenantId, planId);
    return Object.fromEntries(
      rows.map((row) => [
        row.key,
        {
          feature_type: row.type,
          is_enabled: row.is_enabled,
          limit_value: row.limit_value,
          reset_period: row.reset_period,
          enforcement: row.enforcement,
        },
      ])
    );
  }

  /**
   * The plan and its entitlements, for a new subscription to copy. The plan stays share-locked for
   * the rest of the caller's transaction, so no edit lands between reading the two.
   */
  async snapshotForSubscription(
    tenantId: string,
    planId: string,
    executor: Kysely<Database>
  ): Promise<{ plan: Plan; entitlements: PlanFeatureWithFeature[] }> {
    const plan = await this.planRepository.findByIdForShare(tenantId, planId, executor);
    if (!plan) throw new NotFoundException("Plan not found");
    if (plan.status === "Archived") throw new ConflictException("The plan is archived");
    const entitlements = await this.planFeatureRepository.listByPlan(tenantId, planId, executor);
    return { plan, entitlements };
  }

  private async setStatus(
    tenantId: string,
    id: string,
    status: PlanStatus
  ): Promise<PlanDetailResponse> {
    return this.databaseService.withTransaction(async (trx) => {
      const current = await this.planRepository.findByIdForUpdate(tenantId, id, trx);
      if (!current) throw new NotFoundException("Plan not found");
      const plan =
        current.status === status
          ? current
          : await this.planRepository.update(
              tenantId,
              id,
              { status, archived_at: status === "Archived" ? new Date() : null },
              trx
            );
      if (!plan) throw new NotFoundException("Plan not found");
      const rows = await this.planFeatureRepository.listByPlan(tenantId, id, trx);
      return toPlanDetailResponse(plan, rows);
    });
  }

  /** Locks the plan for the rest of the transaction: 404 when it isn't in the tenant, 409 when archived. */
  private async lockEditablePlan(
    tenantId: string,
    id: string,
    trx: Kysely<Database>
  ): Promise<Plan> {
    const plan = await this.planRepository.findByIdForUpdate(tenantId, id, trx);
    if (!plan) throw new NotFoundException("Plan not found");
    if (plan.status === "Archived") throw new ConflictException("The plan is archived");
    return plan;
  }

  /** Loads and share-locks the features: 400 for ids not in the tenant, 409 for archived ones. */
  private async featuresToGrant(
    tenantId: string,
    ids: string[],
    trx: Kysely<Database>
  ): Promise<Map<string, Feature>> {
    const features = new Map(
      (await this.featureService.findForGrant(tenantId, ids, trx)).map((f) => [f.id, f])
    );
    const unknown = ids.filter((id) => !features.has(id));
    if (unknown.length > 0) {
      throw new BadRequestException(`Unknown feature ids: ${unknown.join(", ")}`);
    }
    const archived = [...features.values()].filter((f) => f.status === "Archived");
    if (archived.length > 0) {
      throw new ConflictException(
        `Archived features can't be added: ${archived.map((f) => f.key).join(", ")}`
      );
    }
    return features;
  }

  private assertValidTerms(feature: Feature, terms: EntitlementTermsInput): void {
    const problems = validateEntitlementTerms(feature.type, terms);
    if (problems.length > 0) {
      throw new BadRequestException(problems.map((problem) => `${feature.key}: ${problem}`));
    }
  }
}
