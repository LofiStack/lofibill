import { Injectable } from "@nestjs/common";

import { isCurrencyCode } from "@lofibill/contract/common";

import type {
  FlexpriceClient,
  FlexpriceEntitlementBody,
} from "@/modules/flexprice/flexprice.client.js";
import { FlexpriceRejectedError } from "@/modules/flexprice/flexprice.errors.js";
import {
  entitlementFingerprint,
  toFlexpriceEntitlement,
} from "@/modules/flexprice/mappers/entitlement.js";
import {
  priceFingerprint,
  toBillingPeriod,
  toFlexpriceAmount,
} from "@/modules/flexprice/mappers/price.js";
import {
  createOrAdopt,
  ParentNotSyncedError,
  type SyncContext,
  type Syncer,
  type SyncResult,
  UnsupportedMappingError,
} from "@/modules/flexprice/syncer.js";
import { PlanService } from "@/modules/plan/plan.service.js";

type SyncedEntitlement = { id: string; fingerprint: string };

/** `meta` keys this syncer owns. Others are carried over untouched. */
type PlanMeta = {
  planId?: string;
  /** The one live price. */
  priceId?: string;
  priceFingerprint?: string;
  /** Replaced prices not yet terminated in Flexprice. */
  stalePriceIds?: string[];
  /** Keyed by lofibill feature id. */
  entitlements?: Record<string, SyncedEntitlement>;
  [key: string]: unknown;
};

/**
 * Pushes a plan and its flat recurring price to Flexprice. The plan `code` is the lookup key.
 *
 * Every step that creates something in Flexprice is followed by a `checkpoint`, so a retry after
 * any later failure resumes instead of repeating it:
 *
 * 0. Map the price terms and the entitlements. Unsupported ones fail, and a granted feature not yet
 *    in Flexprice defers (ParentNotSyncedError), before any call.
 * 1. Plan: `row.flexprice_id ?? meta.planId` is updated (name, description); without one, adopt
 *    the plan found by lookup key or create it (a 409 on create adopts what a second lookup
 *    finds), then checkpoint `planId`.
 * 2. Price: when the fingerprint differs, create the new price, then checkpoint it as `priceId`
 *    and move the old `priceId` to `stalePriceIds`. New before old, so a failure in between
 *    leaves two prices (one stale, recorded) rather than none.
 * 3. Terminate every stale price, checkpointing after each, whatever the fingerprint says.
 * 4. Entitlements, diffed against `meta.entitlements` and checkpointed after each call: delete those
 *    no longer granted, create missing ones, and change those whose fingerprint differs. A changed
 *    static (capacity) one is updated; a changed metered (quota) one is deleted and recreated,
 *    because Flexprice's update ignores a null `usage_limit` and keeps a derived grant's quota, so
 *    an update can't reliably change the limit or toggle unlimited.
 *
 * A create whose checkpoint was lost (crash after `createEntitlement` returned) leaves an
 * entitlement Flexprice holds but `meta` doesn't. The retry's create then answers 409, and the
 * syncer adopts it: it finds it among the plan's entitlements by feature and reconciles it like
 * a changed one.
 *
 * Known ceiling: a crash after `createPrice` returns but before its checkpoint is written leaves
 * an unrecorded price, and the retry creates another. A deterministic price `lookup_key`, checked
 * with `GET /prices/lookup/{lookup_key}` before creating, would close it.
 */
@Injectable()
export class PlanSyncer implements Syncer {
  constructor(private readonly planService: PlanService) {}

  async sync({ row, apiKey, client, checkpoint, flexpriceIdOf }: SyncContext): Promise<SyncResult> {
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
    const grants = plan.features.flatMap((grant) => {
      const body = toFlexpriceEntitlement(grant.type, grant, billingPeriod);
      return body ? [{ id: grant.feature_id, body }] : [];
    });
    const desired = new Map<string, { featureId: string; body: FlexpriceEntitlementBody }>();
    for (const { id, body } of grants) {
      const featureId = await flexpriceIdOf("feature", id);
      if (!featureId) throw new ParentNotSyncedError("feature", id);
      desired.set(id, { featureId, body });
    }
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
          await createOrAdopt(
            () =>
              client.createPlan(apiKey, {
                name: plan.name,
                lookup_key: plan.code,
                description: plan.description ?? undefined,
              }),
            () => client.findPlan(apiKey, plan.code)
          )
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

    const save = async (entitlements: Record<string, SyncedEntitlement>) => {
      meta = { ...meta, entitlements };
      await checkpoint({ flexpriceId: planId, meta });
    };
    let synced = { ...meta.entitlements };
    for (const [id, { id: entitlementId }] of Object.entries(synced)) {
      if (desired.has(id)) continue;
      await deleteEntitlement(client, apiKey, entitlementId);
      const { [id]: _, ...rest } = synced;
      synced = rest;
      await save(synced);
    }
    for (const [id, { featureId, body }] of desired) {
      const fingerprint = entitlementFingerprint(body);
      const existing = synced[id];
      if (existing?.fingerprint === fingerprint) continue;
      const create = async () =>
        (
          await client.createEntitlement(apiKey, {
            plan_id: planId,
            feature_id: featureId,
            ...body,
          })
        ).id;
      /** Brings an entitlement Flexprice holds to `body`; returns the id that then holds it. */
      const reconcile = async (entitlementId: string) => {
        if (body.feature_type !== "metered") {
          const { feature_type: _, ...changes } = body;
          await client.updateEntitlement(apiKey, entitlementId, changes);
          return entitlementId;
        }
        await deleteEntitlement(client, apiKey, entitlementId);
        const { [id]: _, ...rest } = synced;
        synced = rest;
        await save(synced);
        return create();
      };

      let entitlementId: string;
      if (existing) {
        entitlementId = await reconcile(existing.id);
      } else {
        try {
          entitlementId = await create();
        } catch (error) {
          // 409: Flexprice already holds this plan and feature (unique while published). An
          // earlier create landed but its checkpoint didn't, or an adopted plan came with it.
          if (!(error instanceof FlexpriceRejectedError && error.status === 409)) throw error;
          const found = (await client.listPlanEntitlements(apiKey, planId)).find(
            (e) => e.feature_id === featureId
          );
          if (!found) throw error;
          entitlementId = await reconcile(found.id);
        }
      }
      synced = { ...synced, [id]: { id: entitlementId, fingerprint } };
      await save(synced);
    }

    return { flexpriceId: planId, meta: { ...meta, stalePriceIds: [], entitlements: synced } };
  }
}

/** 404 is gone already (our earlier delete landed but its checkpoint didn't). */
async function deleteEntitlement(client: FlexpriceClient, apiKey: string, id: string) {
  try {
    await client.deleteEntitlement(apiKey, id);
  } catch (error) {
    if (!(error instanceof FlexpriceRejectedError && error.status === 404)) throw error;
  }
}
