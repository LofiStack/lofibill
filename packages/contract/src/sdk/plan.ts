import { z } from "zod";

import { MAX_PAGE_SIZE } from "../common/index.js";

export const listCatalogPlansQuerySchema = z
  .strictObject({
    // `<number>` types the input, which `z.coerce` otherwise leaves `unknown` for callers.
    limit: z.coerce.number<number>().int().min(1).max(MAX_PAGE_SIZE).default(20),
    cursor: z.uuid().optional().meta({ description: "`next_cursor` from the previous page." }),
  })
  .meta({ id: "ListCatalogPlansQuery" });
export type ListCatalogPlansQuery = z.input<typeof listCatalogPlansQuerySchema>;

// Fields with a fixed set of values aren't enums in these responses, so a client built before a value
// was added still accepts it.
const catalogEntitlementSchema = z
  .object({
    key: z.string(),
    name: z.string(),
    type: z.string().meta({
      description: "`flag`, `quota` or `capacity`. More may be added.",
      example: "quota",
    }),
    is_enabled: z.boolean(),
    limit_value: z.number().int().nullable().meta({ description: "Null is unlimited." }),
    reset_period: z.string().meta({
      description: "`none`, `day`, `week`, `month`, `year` or `billing_cycle`. More may be added.",
      example: "month",
    }),
    enforcement: z.string().nullable().meta({
      description: "`hard` or `soft`, null for a flag. More may be added.",
      example: "hard",
    }),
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
    billing_interval: z.string().meta({
      description: "`day`, `week`, `month` or `year`. More may be added.",
      example: "month",
    }),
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
