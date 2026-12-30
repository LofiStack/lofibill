import type { z } from "zod";

import type { CatalogPlan, listCatalogPlansQuerySchema } from "@lofibill/contract/sdk";
import type {
  PlanDetailResponse,
  PlanEntitlementResponse,
  PlanResponse,
} from "@lofibill/contract/staff";

import type { FeatureType } from "@/database/types/feature.table.js";
import type { Plan } from "@/database/types/plan.table.js";
import type { Enforcement, ResetPeriod } from "@/database/types/plan-feature.table.js";

export { tenantIdParamSchema } from "@lofibill/contract/common";
export {
  type CatalogPlanList,
  catalogPlanListSchema,
  listCatalogPlansQuerySchema,
} from "@lofibill/contract/sdk";
// The schemas are shared with the web app, so they live in the contract; this file keeps the
// mapping from database rows, which the contract can't know about.
export {
  type CreatePlan,
  createPlanSchema,
  type EntitlementTermsInput,
  entitlementTermsSchema,
  featureIdParamSchema,
  type ListPlansQuery,
  listPlansQuerySchema,
  type PlanDetailResponse,
  type PlanEntitlementInput,
  type PlanEntitlementResponse,
  type PlanListResponse,
  type PlanResponse,
  planDetailResponseSchema,
  planEntitlementResponseSchema,
  planIdParamSchema,
  planListResponseSchema,
  planResponseSchema,
  type UpdatePlan,
  updatePlanSchema,
} from "@lofibill/contract/staff";

export function toPlanResponse(plan: Plan): PlanResponse {
  return {
    id: plan.id,
    tenant_id: plan.tenant_id,
    code: plan.code,
    name: plan.name,
    description: plan.description,
    currency: plan.currency,
    amount: plan.amount,
    billing_interval: plan.billing_interval,
    interval_count: plan.interval_count,
    trial_days: plan.trial_days,
    status: plan.status,
    archived_at: plan.archived_at?.toISOString() ?? null,
    created_at: plan.created_at.toISOString(),
    updated_at: plan.updated_at.toISOString(),
  };
}

/** An entitlement row joined with its feature's key, name and type. */
export interface PlanEntitlementRow {
  feature_id: string;
  key: string;
  name: string;
  type: FeatureType;
  is_enabled: boolean;
  limit_value: number | null;
  reset_period: ResetPeriod;
  enforcement: Enforcement | null;
  created_at: Date;
  updated_at: Date;
}

export function toPlanEntitlementResponse(row: PlanEntitlementRow): PlanEntitlementResponse {
  return {
    feature_id: row.feature_id,
    key: row.key,
    name: row.name,
    type: row.type,
    is_enabled: row.is_enabled,
    limit_value: row.limit_value,
    reset_period: row.reset_period,
    enforcement: row.enforcement,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

export function toPlanDetailResponse(
  plan: Plan,
  entitlements: PlanEntitlementRow[]
): PlanDetailResponse {
  return { ...toPlanResponse(plan), features: entitlements.map(toPlanEntitlementResponse) };
}

/** The query after parsing, with the default limit filled in. */
export type ListCatalogPlans = z.output<typeof listCatalogPlansQuerySchema>;

/** What a tenant's app sees: no tenant, status, internal ids or timestamps. */
export function toCatalogPlan(plan: Plan, entitlements: PlanEntitlementRow[]): CatalogPlan {
  return {
    id: plan.id,
    code: plan.code,
    name: plan.name,
    description: plan.description,
    currency: plan.currency,
    amount: plan.amount,
    billing_interval: plan.billing_interval,
    interval_count: plan.interval_count,
    trial_days: plan.trial_days,
    features: entitlements.map((row) => ({
      key: row.key,
      name: row.name,
      type: row.type,
      is_enabled: row.is_enabled,
      limit_value: row.limit_value,
      reset_period: row.reset_period,
      enforcement: row.enforcement,
    })),
  };
}
