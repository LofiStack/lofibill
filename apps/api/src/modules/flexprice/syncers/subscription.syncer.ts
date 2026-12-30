import { Injectable } from "@nestjs/common";

import { isCurrencyCode } from "@lofibill/contract/common";

import type { FlexpriceSubscriptionBody } from "@/modules/flexprice/flexprice.client.js";
import { FlexpriceRejectedError } from "@/modules/flexprice/flexprice.errors.js";
import {
  fingerprintBillingPeriod,
  priceFingerprint,
  toBillingPeriod,
  toFlexpriceAmount,
} from "@/modules/flexprice/mappers/price.js";
import {
  ParentNotSyncedError,
  type SyncContext,
  type Syncer,
  type SyncResult,
  UnsupportedMappingError,
} from "@/modules/flexprice/syncer.js";
import { PlanService } from "@/modules/plan/plan.service.js";
import { SubscriptionService } from "@/modules/subscription/subscription.service.js";

/**
 * Pushes a subscription to Flexprice once, on the terms the customer signed up at. The subscription
 * id is the lookup key. It waits for its customer and its plan to be synced first.
 *
 * Known ceiling: Flexprice accepts the same lookup key twice, so if it commits a create after our 10
 * second timeout and the retry's search still misses it, a second subscription is created.
 */
@Injectable()
export class SubscriptionSyncer implements Syncer {
  constructor(
    private readonly subscriptionService: SubscriptionService,
    private readonly planService: PlanService
  ) {}

  async sync({ row, apiKey, client, flexpriceIdOf, syncRowOf }: SyncContext): Promise<SyncResult> {
    // Nothing about a subscription changes after it is created.
    if (row.flexprice_id) return { flexpriceId: row.flexprice_id, meta: row.meta };

    const subscription = await this.subscriptionService.findRow(row.tenant_id, row.entity_id);
    // Before the parents: a plan on this interval fails too, and "parent plan failed" hides why.
    const billingPeriod = toBillingPeriod(
      subscription.billing_interval,
      subscription.interval_count
    );
    if (!billingPeriod) {
      throw new UnsupportedMappingError(
        `unsupported billing interval: ${subscription.interval_count} ${subscription.billing_interval}`
      );
    }
    const customerId = await flexpriceIdOf("account", subscription.account_id);
    if (!customerId) throw new ParentNotSyncedError("account", subscription.account_id);

    // An id alone isn't enough: the plan's is saved before its price exists, and an edited plan
    // holds a stale price until it syncs again.
    const planRow = await syncRowOf("plan", subscription.plan_id);
    const priceId = planRow?.meta.priceId;
    const heldFingerprint = planRow?.meta.priceFingerprint;
    if (
      planRow?.status !== "synced" ||
      !planRow.flexprice_id ||
      typeof priceId !== "string" ||
      typeof heldFingerprint !== "string"
    ) {
      throw new ParentNotSyncedError("plan", subscription.plan_id);
    }

    // An amount can be overridden, a period can't, and billing the wrong one silently is worse
    // than a failed row.
    const plan = await this.planService.findOne(row.tenant_id, subscription.plan_id);
    if (toBillingPeriod(plan.billing_interval, plan.interval_count) !== billingPeriod) {
      throw new UnsupportedMappingError(
        "the plan's billing period changed before this subscription synced"
      );
    }
    // The plan is back at this period but Flexprice's price isn't yet: wait for the plan to sync.
    if (fingerprintBillingPeriod(heldFingerprint) !== billingPeriod) {
      throw new ParentNotSyncedError("plan", subscription.plan_id);
    }
    if (!isCurrencyCode(subscription.currency)) {
      throw new UnsupportedMappingError(`unsupported currency: ${subscription.currency}`);
    }

    const existing = await client.findSubscription(apiKey, subscription.id);
    if (existing) return { flexpriceId: existing.id, meta: {} };

    const body: FlexpriceSubscriptionBody = {
      customer_id: customerId,
      plan_id: planRow.flexprice_id,
      lookup_key: subscription.id,
      currency: subscription.currency.toLowerCase(),
      billing_period: billingPeriod,
      // The period already carries the count (month 3 is QUARTERLY).
      billing_period_count: 1,
      billing_cycle: "anniversary",
      start_date: subscription.started_at.toISOString(),
      // Always sent: omitted, Flexprice uses the price's trial.
      trial_period_days: subscription.trial_days,
      // lofibill's gateway collects the money, not Flexprice.
      collection_method: "send_invoice",
      payment_behavior: "default_active",
      // Without it Flexprice bills every live price of the plan.
      include_price_ids: [priceId],
    };
    // Compared with the price Flexprice holds, not the plan's current amount: the plan can be
    // edited after its sync row was read.
    if (heldFingerprint !== priceFingerprint(subscription)) {
      const amount = toFlexpriceAmount(subscription.amount, subscription.currency);
      body.override_line_items = [{ price_id: priceId, amount }];
    }
    try {
      const { id } = await client.createSubscription(apiKey, body);
      return { flexpriceId: id, meta: {} };
    } catch (error) {
      if (!(error instanceof FlexpriceRejectedError && error.status === 400)) throw error;
      // An ended price is a 400: the plan was edited, and its price replaced, after its row was read.
      const current = await syncRowOf("plan", subscription.plan_id);
      if (current?.status === "synced" && current.meta.priceId === priceId) throw error;
      throw new ParentNotSyncedError("plan", subscription.plan_id);
    }
  }
}
