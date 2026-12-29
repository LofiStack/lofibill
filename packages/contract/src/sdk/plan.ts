import { z } from "zod";

import {
  BILLING_INTERVALS,
  ENFORCEMENTS,
  FEATURE_TYPES,
  MAX_PAGE_SIZE,
  RESET_PERIODS,
} from "../common/index.js";

export const listCatalogPlansQuerySchema = z
  .strictObject({
    // `<number>` types the input, which `z.coerce` otherwise leaves `unknown` for callers.
    limit: z.coerce.number<number>().int().min(1).max(MAX_PAGE_SIZE).default(20),
    cursor: z.uuid().optional().meta({ description: "`next_cursor` from the previous page." }),
  })
  .meta({ id: "ListCatalogPlansQuery" });
export type ListCatalogPlansQuery = z.input<typeof listCatalogPlansQuerySchema>;

const catalogEntitlementSchema = z
  .object({
    key: z.string(),
    name: z.string(),
    type: z.enum(FEATURE_TYPES),
    is_enabled: z.boolean(),
    limit_value: z.number().int().nullable().meta({ description: "Null is unlimited." }),
    reset_period: z.enum(RESET_PERIODS),
    enforcement: z.enum(ENFORCEMENTS).nullable(),
  })
  .meta({ id: "CatalogEntitlement" });

export const catalogPlanSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    currency: z.string(),
    amount: z.number().int().meta({ description: "In the currency's minor unit." }),
    billing_interval: z.enum(BILLING_INTERVALS),
    interval_count: z.number().int(),
    trial_days: z.number().int(),
    features: z.array(catalogEntitlementSchema),
  })
  .meta({ id: "CatalogPlan" });
export type CatalogPlan = z.infer<typeof catalogPlanSchema>;

export const catalogPlanListSchema = z
  .object({
    data: z.array(catalogPlanSchema),
    next_cursor: z.uuid().nullable().meta({ description: "Null on the last page." }),
  })
  .meta({ id: "CatalogPlanList" });
export type CatalogPlanList = z.infer<typeof catalogPlanListSchema>;
