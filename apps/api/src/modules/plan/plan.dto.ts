import { z } from "zod";

import { FEATURE_TYPES, type FeatureType } from "@/database/types/feature.table.js";
import { BILLING_INTERVALS, PLAN_STATUSES, type Plan } from "@/database/types/plan.table.js";
import {
  ENFORCEMENTS,
  type Enforcement,
  RESET_PERIODS,
  type ResetPeriod,
} from "@/database/types/plan-feature.table.js";

import { isCurrencyCode } from "./currencies.js";

const MAX_PAGE_SIZE = 100;
/** The `amount` column is a Postgres `integer`. */
const MAX_AMOUNT = 2_147_483_647;
const MAX_FEATURES_PER_PLAN = 100;

const nameSchema = z.string().trim().min(1).max(120).meta({ example: "Pro" });
const descriptionSchema = z.string().trim().max(1000);
const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(isCurrencyCode, "Must be an active ISO 4217 currency code")
  .meta({ description: "ISO 4217. Cannot be changed later.", example: "USD" });
const amountSchema = z.number().int().min(0).max(MAX_AMOUNT).meta({
  description:
    "Price per billing cycle in the currency's minor unit: 2900 is USD 29.00. 0 is free.",
  example: 2900,
});
const billingIntervalSchema = z.enum(BILLING_INTERVALS);
const intervalCountSchema = z.number().int().min(1).max(36).meta({
  description: "Billed every `interval_count` `billing_interval`s: month and 3 is quarterly.",
});
const trialDaysSchema = z.number().int().min(0).max(365);

export const tenantIdParamSchema = z.uuid();
export const planIdParamSchema = z.uuid();
export const featureIdParamSchema = z.uuid();

/**
 * The terms of one entitlement. Which combinations are valid depends on the feature's type, which
 * the service checks (`validateEntitlementTerms`). The defaults make `{}` a valid flag.
 */
export const entitlementTermsSchema = z
  .strictObject({
    is_enabled: z.boolean().default(true).meta({
      description: 'False lists the feature as "not included", and the check denies it.',
    }),
    limit_value: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .nullable()
      .default(null)
      .meta({
        description:
          "Max amount per period (quota) or max count (capacity). Null is unlimited, 0 is none. Must be null for a flag.",
        example: 100000,
      }),
    reset_period: z.enum(RESET_PERIODS).default("none").meta({
      description:
        "`none` for flags and capacities. Anything else for a quota; `billing_cycle` follows the subscription's period.",
    }),
    enforcement: z.enum(ENFORCEMENTS).nullable().default(null).meta({
      description:
        "`hard` denies at the limit, `soft` allows and records the overage. Null for a flag, required otherwise.",
    }),
  })
  .meta({ id: "EntitlementTerms" });
export type EntitlementTermsInput = z.infer<typeof entitlementTermsSchema>;

const planEntitlementSchema = z
  .strictObject({ feature_id: z.uuid(), ...entitlementTermsSchema.shape })
  .meta({ id: "PlanEntitlement" });
export type PlanEntitlementInput = z.infer<typeof planEntitlementSchema>;

export const createPlanSchema = z
  .strictObject({
    code: z
      .string()
      .max(64)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Must be lowercase letters and digits, joined by dashes")
      .meta({
        description: "Unique within the tenant. Cannot be changed later.",
        example: "pro-monthly",
      }),
    name: nameSchema,
    description: descriptionSchema.optional(),
    currency: currencySchema,
    amount: amountSchema,
    billing_interval: billingIntervalSchema,
    interval_count: intervalCountSchema.default(1),
    trial_days: trialDaysSchema.default(0),
    features: z
      .array(planEntitlementSchema)
      .max(MAX_FEATURES_PER_PLAN)
      .default([])
      .refine(
        (features) => new Set(features.map((f) => f.feature_id)).size === features.length,
        "Each feature can appear only once"
      )
      .meta({ description: "The plan's entitlements, saved with the plan in one transaction." }),
  })
  .meta({ id: "CreatePlan" });
export type CreatePlan = z.infer<typeof createPlanSchema>;

/** `code` and `currency` are absent on purpose: they can't change. Null clears the description. */
export const updatePlanSchema = z
  .strictObject({
    name: nameSchema.optional(),
    description: descriptionSchema.nullable().optional(),
    amount: amountSchema.optional(),
    billing_interval: billingIntervalSchema.optional(),
    interval_count: intervalCountSchema.optional(),
    trial_days: trialDaysSchema.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Provide at least one field to update")
  .meta({ id: "UpdatePlan" });
export type UpdatePlan = z.infer<typeof updatePlanSchema>;

export const listPlansQuerySchema = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
    cursor: z.uuid().optional().meta({ description: "`next_cursor` from the previous page." }),
    status: z.enum(PLAN_STATUSES).default("Active"),
    billing_interval: billingIntervalSchema.optional(),
    currency: currencySchema.optional(),
  })
  .meta({ id: "ListPlansQuery" });
export type ListPlansQuery = z.infer<typeof listPlansQuerySchema>;

export const planResponseSchema = z
  .object({
    id: z.uuid(),
    tenant_id: z.uuid(),
    code: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    currency: z.string(),
    amount: z.number().int(),
    billing_interval: billingIntervalSchema,
    interval_count: z.number().int(),
    trial_days: z.number().int(),
    status: z.enum(PLAN_STATUSES),
    archived_at: z.iso.datetime().nullable(),
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
  })
  .meta({ id: "Plan" });
export type PlanResponse = z.infer<typeof planResponseSchema>;

export const planEntitlementResponseSchema = z
  .object({
    feature_id: z.uuid(),
    key: z.string(),
    name: z.string(),
    type: z.enum(FEATURE_TYPES),
    is_enabled: z.boolean(),
    limit_value: z.number().int().nullable(),
    reset_period: z.enum(RESET_PERIODS),
    enforcement: z.enum(ENFORCEMENTS).nullable(),
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
  })
  .meta({ id: "PlanEntitlementDetail" });
export type PlanEntitlementResponse = z.infer<typeof planEntitlementResponseSchema>;

export const planDetailResponseSchema = z
  .object({ ...planResponseSchema.shape, features: z.array(planEntitlementResponseSchema) })
  .meta({ id: "PlanDetail" });
export type PlanDetailResponse = z.infer<typeof planDetailResponseSchema>;

export const planListResponseSchema = z
  .object({
    data: z.array(planResponseSchema),
    next_cursor: z.uuid().nullable().meta({ description: "Null on the last page." }),
  })
  .meta({ id: "PlanList" });
export type PlanListResponse = z.infer<typeof planListResponseSchema>;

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
