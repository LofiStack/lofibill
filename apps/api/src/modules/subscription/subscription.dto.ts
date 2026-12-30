import type { Subscription as SubscriptionResponse } from "@lofibill/contract/sdk";

import type { Subscription } from "@/database/types/subscription.table.js";

// The schemas live in the contract; this file keeps the mapping from a database row.
export {
  type CreateSubscription,
  createSubscriptionSchema,
  idempotencyKeySchema,
  type Subscription as SubscriptionResponse,
  subscriptionSchema,
} from "@lofibill/contract/sdk";

/** The status isn't stored: it follows from the dates and `now`. */
function statusAt(row: Subscription, now: Date): string {
  if (row.canceled_at) return "Canceled";
  return row.trial_ends_at && now < row.trial_ends_at ? "Trialing" : "Active";
}

export function toSubscription(row: Subscription, now: Date): SubscriptionResponse {
  return {
    id: row.id,
    customer_id: row.account_id,
    plan_id: row.plan_id,
    status: statusAt(row, now),
    currency: row.currency,
    amount: row.amount,
    billing_interval: row.billing_interval,
    interval_count: row.interval_count,
    started_at: row.started_at.toISOString(),
    trial_ends_at: row.trial_ends_at?.toISOString() ?? null,
    canceled_at: row.canceled_at?.toISOString() ?? null,
    created_at: row.created_at.toISOString(),
  };
}
