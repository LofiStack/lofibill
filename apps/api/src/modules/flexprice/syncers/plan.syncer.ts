import { Injectable } from "@nestjs/common";

import { isCurrencyCode } from "@lofibill/contract/common";

import { FlexpriceRejectedError } from "@/modules/flexprice/flexprice.errors.js";
import {
  priceFingerprint,
  toBillingPeriod,
  toFlexpriceAmount,
} from "@/modules/flexprice/mappers/price.js";
import {
  type SyncContext,
  type Syncer,
  type SyncResult,
  UnsupportedMappingError,
} from "@/modules/flexprice/syncer.js";
import { PlanService } from "@/modules/plan/plan.service.js";

/** `meta` keys this syncer owns. Others (Task 11's `entitlements`) are carried over untouched. */
type PlanMeta = {
  planId?: string;
  /** The one live price. */
  priceId?: string;
  priceFingerprint?: string;
  /** Replaced prices not yet terminated in Flexprice. */
  stalePriceIds?: string[];
  [key: string]: unknown;
};

/**
 * Pushes a plan and its flat recurring price to Flexprice. The plan `code` is the lookup key.
 *
 * Every step that creates something in Flexprice is followed by a `checkpoint`, so a retry after
 * any later failure resumes instead of repeating it:
 *
 * 0. Map the price terms. Unsupported ones fail before any call.
 * 1. Plan: `row.flexprice_id ?? meta.planId` is updated (name, description); without one, adopt
 *    the plan found by lookup key or create it, then checkpoint `planId`.
 * 2. Price: when the fingerprint differs, create the new price, then checkpoint it as `priceId`
 *    and move the old `priceId` to `stalePriceIds`. New before old, so a failure in between
 *    leaves two prices (one stale, recorded) rather than none.
 * 3. Terminate every stale price, checkpointing after each, whatever the fingerprint says.
 *
 * Known ceiling: a crash after `createPrice` returns but before its checkpoint is written leaves
 * an unrecorded price, and the retry creates another. A deterministic price `lookup_key`, checked
 * with `GET /prices/lookup/{lookup_key}` before creating, would close it.
 */
@Injectable()
export class PlanSyncer implements Syncer {
  constructor(private readonly planService: PlanService) {}

  async sync({ row, apiKey, client, checkpoint }: SyncContext): Promise<SyncResult> {
    const plan = await this.planService.findOne(row.tenant_id, row.entity_id);
    const billingPeriod = toBillingPeriod(plan.billing_interval, plan.interval_count);
    if (!billingPeriod) {
      throw new UnsupportedMappingError(
        `unsupported billing interval: ${plan.interval_count} ${plan.billing_interval}`
      );
    }
    if (!isCurrencyCode(plan.currency)) {
      throw new UnsupportedMappingError(`unsupported currency: ${plan.currency}`);
    }
    const amount = toFlexpriceAmount(plan.amount, plan.currency);
    const fingerprint = priceFingerprint(plan);
    let meta: PlanMeta = { ...(row.meta as PlanMeta) };

    let planId = row.flexprice_id ?? meta.planId;
    if (planId) {
      await client.updatePlan(apiKey, planId, {
        name: plan.name,
        // `*string` omitempty: omitted keeps the old description, "" clears it.
        description: plan.description ?? "",
      });
    } else {
      planId =
        (await client.findPlan(apiKey, plan.code))?.id ??
        (
          await client.createPlan(apiKey, {
            name: plan.name,
            lookup_key: plan.code,
            description: plan.description ?? undefined,
          })
        ).id;
      await checkpoint({ flexpriceId: planId, meta: { ...meta, planId } });
    }
    meta = { ...meta, planId };

    if (meta.priceFingerprint !== fingerprint) {
      const { id } = await client.createPrice(apiKey, {
        entity_type: "PLAN",
        entity_id: planId,
        type: "FIXED",
        price_unit_type: "FIAT",
        billing_model: "FLAT_FEE",
        billing_period: billingPeriod,
        // The period already carries the count (month 3 is QUARTERLY).
        billing_period_count: 1,
        invoice_cadence: "ADVANCE",
        amount,
        currency: plan.currency.toLowerCase(),
        trial_period_days: plan.trial_days,
      });
      const stale = [...(meta.stalePriceIds ?? []), ...(meta.priceId ? [meta.priceId] : [])];
      meta = { ...meta, priceId: id, priceFingerprint: fingerprint, stalePriceIds: stale };
      await checkpoint({ flexpriceId: planId, meta });
    }

    for (const staleId of [...(meta.stalePriceIds ?? [])]) {
      try {
        await client.deletePrice(apiKey, staleId);
      } catch (error) {
        // ponytail: 400 is Flexprice's "price is already terminated" (our earlier delete landed but
        // its checkpoint didn't), 404 is gone. Other 400 causes are taken as done too, since `{}`
        // carries no end date to reject; read the error code if that ever proves wrong.
        const gone =
          error instanceof FlexpriceRejectedError && (error.status === 400 || error.status === 404);
        if (!gone) throw error;
      }
      meta = { ...meta, stalePriceIds: (meta.stalePriceIds ?? []).filter((id) => id !== staleId) };
      await checkpoint({ flexpriceId: planId, meta });
    }

    return { flexpriceId: planId, meta: { ...meta, stalePriceIds: [] } };
  }
}
