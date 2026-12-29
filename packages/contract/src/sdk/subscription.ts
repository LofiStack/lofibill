import { z } from "zod";

import { BILLING_INTERVALS } from "../common/index.js";

// Lowercase: `z.uuid()` accepts upper case, but Postgres returns ids in lower case, and a retry is
// recognised by comparing the two.
const idSchema = z.uuid().toLowerCase();

export const createSubscriptionSchema = z
  .strictObject({ customer_id: idSchema, plan_id: idSchema })
  .meta({ id: "CreateSubscription" });
export type CreateSubscription = z.infer<typeof createSubscriptionSchema>;

/** The `Idempotency-Key` header. */
export const idempotencyKeySchema = z.string().trim().min(1).max(255);

export const subscriptionSchema = z
  .object({
    id: z.uuid(),
    customer_id: z.uuid(),
    plan_id: z.uuid(),
    // Not an enum, so a client built before a status was added still accepts it.
    status: z.string().meta({
      description: "`Trialing`, `Active` or `Canceled`. More may be added.",
      example: "Active",
    }),
    currency: z.string(),
    amount: z.number().int().meta({
      description: "In the currency's minor unit. The plan's price when the subscription started.",
    }),
    billing_interval: z.enum(BILLING_INTERVALS),
    interval_count: z.number().int(),
    started_at: z.iso.datetime(),
    trial_ends_at: z.iso.datetime().nullable().meta({ description: "Null without a trial." }),
    canceled_at: z.iso.datetime().nullable(),
    created_at: z.iso.datetime(),
  })
  .meta({ id: "Subscription" });
export type Subscription = z.infer<typeof subscriptionSchema>;
