import type { PlanDetailResponse } from "@lofibill/contract/staff";

import type { FlexpriceSync } from "@/database/types/flexprice-sync.table.js";
import type { FlexpriceClient } from "@/modules/flexprice/flexprice.client.js";
import {
  FlexpriceRejectedError,
  FlexpriceTransientError,
} from "@/modules/flexprice/flexprice.errors.js";
import {
  entitlementFingerprint,
  toFlexpriceEntitlement,
} from "@/modules/flexprice/mappers/entitlement.js";
import { priceFingerprint } from "@/modules/flexprice/mappers/price.js";
import {
  ParentNotSyncedError,
  type SyncContext,
  UnsupportedMappingError,
} from "@/modules/flexprice/syncer.js";
import type { PlanService } from "@/modules/plan/plan.service.js";

import { PlanSyncer } from "./plan.syncer.js";

const TENANT = "0197e0a8-0000-7000-8000-000000000001";
const PLAN_ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e";

const plan = (overrides: Partial<PlanDetailResponse> = {}) =>
  ({
    id: PLAN_ID,
    code: "pro",
    name: "Pro",
    description: "For teams",
    currency: "USD",
    amount: 2900,
    billing_interval: "month",
    interval_count: 1,
    trial_days: 14,
    features: [],
    ...overrides,
  }) as PlanDetailResponse;

const FP = priceFingerprint(plan());

const priceBody = (planId: string) => ({
  entity_type: "PLAN",
  entity_id: planId,
  type: "FIXED",
  price_unit_type: "FIAT",
  billing_model: "FLAT_FEE",
  billing_period: "MONTHLY",
  billing_period_count: 1,
  invoice_cadence: "ADVANCE",
  amount: "29.00",
  currency: "usd",
  trial_period_days: 14,
});

describe("PlanSyncer", () => {
  const planService = { findOne: vi.fn() };
  const client = {
    findPlan: vi.fn(),
    createPlan: vi.fn(),
    updatePlan: vi.fn(),
    createPrice: vi.fn(),
    deletePrice: vi.fn(),
    createEntitlement: vi.fn(),
    updateEntitlement: vi.fn(),
    deleteEntitlement: vi.fn(),
    listPlanEntitlements: vi.fn(),
  };
  const flexpriceIdOf = vi.fn();
  const checkpoint = vi.fn();
  const syncer = new PlanSyncer(planService as unknown as PlanService);
  const ctx = (
    flexpriceId: string | null = null,
    meta: Record<string, unknown> = {}
  ): SyncContext => ({
    row: {
      tenant_id: TENANT,
      entity_type: "plan",
      entity_id: PLAN_ID,
      flexprice_id: flexpriceId,
      meta,
    } as FlexpriceSync,
    apiKey: "k",
    client: client as unknown as FlexpriceClient,
    flexpriceIdOf,
    syncRowOf: vi.fn(),
    checkpoint,
  });
  /** The meta and id the last checkpoint saved: what a retry after a crash would read. */
  const lastSaved = () =>
    checkpoint.mock.calls.at(-1)?.[0] as Parameters<SyncContext["checkpoint"]>[0];

  beforeEach(() => {
    vi.resetAllMocks();
    planService.findOne.mockResolvedValue(plan());
    client.findPlan.mockResolvedValue(undefined);
    client.createPlan.mockResolvedValue({ id: "plan_1" });
    client.updatePlan.mockResolvedValue({ id: "plan_1" });
    client.createPrice.mockResolvedValue({ id: "price_1" });
    client.deletePrice.mockResolvedValue(undefined);
    checkpoint.mockResolvedValue(undefined);
  });

  it("creates a plan then a flat price", async () => {
    await expect(syncer.sync(ctx())).resolves.toEqual({
      flexpriceId: "plan_1",
      meta: {
        planId: "plan_1",
        priceId: "price_1",
        priceFingerprint: FP,
        stalePriceIds: [],
        entitlements: {},
      },
    });
    expect(planService.findOne).toHaveBeenCalledWith(TENANT, PLAN_ID);
    expect(client.findPlan).toHaveBeenCalledWith("k", "pro");
    expect(client.createPlan).toHaveBeenCalledWith("k", {
      name: "Pro",
      lookup_key: "pro",
      description: "For teams",
    });
    expect(client.createPrice).toHaveBeenCalledWith("k", priceBody("plan_1"));
    expect(client.deletePrice).not.toHaveBeenCalled();
    expect(checkpoint).toHaveBeenCalledWith({ flexpriceId: "plan_1", meta: { planId: "plan_1" } });
  });

  it("adopts the plan found after a 409 on create (an earlier create's response was lost)", async () => {
    client.createPlan.mockRejectedValue(new FlexpriceRejectedError("already exists", 409));
    client.findPlan.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ id: "plan_9" });
    await expect(syncer.sync(ctx())).resolves.toMatchObject({ flexpriceId: "plan_9" });
    expect(client.createPrice).toHaveBeenCalledWith("k", priceBody("plan_9"));
  });

  it("adopts an existing plan by lookup key", async () => {
    client.findPlan.mockResolvedValue({ id: "plan_existing" });
    await expect(syncer.sync(ctx())).resolves.toMatchObject({ flexpriceId: "plan_existing" });
    expect(client.createPlan).not.toHaveBeenCalled();
    expect(client.createPrice).toHaveBeenCalledWith("k", priceBody("plan_existing"));
  });

  it("updates name and description, sending an empty description to clear it", async () => {
    planService.findOne.mockResolvedValue(plan({ description: null }));
    const meta = { planId: "plan_1", priceId: "price_1", priceFingerprint: FP };
    await syncer.sync(ctx("plan_1", meta));
    expect(client.updatePlan).toHaveBeenCalledWith("k", "plan_1", { name: "Pro", description: "" });
    expect(client.findPlan).not.toHaveBeenCalled();
  });

  it("does not touch the price when its fingerprint is unchanged", async () => {
    const meta = {
      planId: "plan_1",
      priceId: "price_1",
      priceFingerprint: FP,
      other: 1,
    };
    await expect(syncer.sync(ctx("plan_1", meta))).resolves.toEqual({
      flexpriceId: "plan_1",
      // Keys owned by others survive.
      meta: { ...meta, stalePriceIds: [], entitlements: {} },
    });
    expect(client.createPrice).not.toHaveBeenCalled();
    expect(client.deletePrice).not.toHaveBeenCalled();
  });

  it("an amount change creates a new price and deletes the old one, leaving exactly one price id in meta", async () => {
    planService.findOne.mockResolvedValue(plan({ amount: 3900 }));
    client.createPrice.mockResolvedValue({ id: "price_2" });
    const order: string[] = [];
    client.createPrice.mockImplementation(async () => {
      order.push("create");
      return { id: "price_2" };
    });
    client.deletePrice.mockImplementation(async () => {
      order.push("delete");
    });
    const result = await syncer.sync(
      ctx("plan_1", { planId: "plan_1", priceId: "price_1", priceFingerprint: FP })
    );
    expect(order).toEqual(["create", "delete"]);
    expect(client.createPrice).toHaveBeenCalledWith("k", {
      ...priceBody("plan_1"),
      amount: "39.00",
    });
    expect(client.deletePrice).toHaveBeenCalledWith("k", "price_1");
    expect(result.meta).toEqual({
      planId: "plan_1",
      priceId: "price_2",
      priceFingerprint: priceFingerprint(plan({ amount: 3900 })),
      stalePriceIds: [],
      entitlements: {},
    });
  });

  it("maps a quarter to QUARTERLY with a count of 1", async () => {
    planService.findOne.mockResolvedValue(plan({ interval_count: 3 }));
    await syncer.sync(ctx());
    expect(client.createPrice).toHaveBeenCalledWith(
      "k",
      expect.objectContaining({ billing_period: "QUARTERLY", billing_period_count: 1 })
    );
  });

  it("fails with UnsupportedMappingError for a two week interval, before any call", async () => {
    planService.findOne.mockResolvedValue(plan({ billing_interval: "week", interval_count: 2 }));
    await expect(syncer.sync(ctx())).rejects.toEqual(
      new UnsupportedMappingError("unsupported billing interval: 2 week")
    );
    expect(client.findPlan).not.toHaveBeenCalled();
    expect(client.createPlan).not.toHaveBeenCalled();
  });

  describe("crash windows", () => {
    it("a retry after createPlan succeeded but createPrice failed reuses the stored plan id", async () => {
      client.createPrice.mockRejectedValueOnce(new FlexpriceTransientError("boom"));
      await expect(syncer.sync(ctx())).rejects.toBeInstanceOf(FlexpriceTransientError);
      const saved = lastSaved();
      expect(saved).toEqual({ flexpriceId: "plan_1", meta: { planId: "plan_1" } });

      vi.clearAllMocks();
      await expect(syncer.sync(ctx(saved.flexpriceId, saved.meta))).resolves.toMatchObject({
        flexpriceId: "plan_1",
        meta: { priceId: "price_1", stalePriceIds: [] },
      });
      expect(client.findPlan).not.toHaveBeenCalled();
      expect(client.createPlan).not.toHaveBeenCalled();
      expect(client.createPrice).toHaveBeenCalledTimes(1);
    });

    it("a retry after createPrice but before deletePrice deletes the old price without a new one", async () => {
      planService.findOne.mockResolvedValue(plan({ amount: 3900 }));
      client.createPrice.mockResolvedValue({ id: "price_2" });
      client.deletePrice.mockRejectedValueOnce(new FlexpriceTransientError("boom"));
      await expect(
        syncer.sync(ctx("plan_1", { planId: "plan_1", priceId: "price_1", priceFingerprint: FP }))
      ).rejects.toBeInstanceOf(FlexpriceTransientError);
      const saved = lastSaved();
      expect(saved.meta).toMatchObject({ priceId: "price_2", stalePriceIds: ["price_1"] });

      vi.clearAllMocks();
      const result = await syncer.sync(ctx("plan_1", saved.meta));
      expect(client.createPrice).not.toHaveBeenCalled();
      expect(client.deletePrice).toHaveBeenCalledExactlyOnceWith("k", "price_1");
      expect(result.meta).toMatchObject({ priceId: "price_2", stalePriceIds: [] });
    });

    it("a stale price Flexprice already ended (400) counts as deleted", async () => {
      client.deletePrice.mockRejectedValue(new FlexpriceRejectedError("already terminated", 400));
      const meta = {
        planId: "plan_1",
        priceId: "price_2",
        priceFingerprint: FP,
        stalePriceIds: ["price_1"],
      };
      await expect(syncer.sync(ctx("plan_1", meta))).resolves.toMatchObject({
        meta: { priceId: "price_2", stalePriceIds: [] },
      });
      expect(client.createPrice).not.toHaveBeenCalled();
    });

    it("a stale delete rejected for another reason is not swallowed", async () => {
      client.deletePrice.mockRejectedValue(new FlexpriceRejectedError("conflict", 409));
      const meta = {
        planId: "plan_1",
        priceId: "price_2",
        priceFingerprint: FP,
        stalePriceIds: ["price_1"],
      };
      await expect(syncer.sync(ctx("plan_1", meta))).rejects.toBeInstanceOf(FlexpriceRejectedError);
    });
  });

  describe("entitlements", () => {
    const FLAG = "0197e0a8-0000-7000-8000-00000000000b";
    const QUOTA = "0197e0a8-0000-7000-8000-00000000000a";
    const SEATS = "0197e0a8-0000-7000-8000-00000000000c";
    const GONE = "0197e0a8-0000-7000-8000-00000000000d";
    const flexIds: Record<string, string> = {
      [FLAG]: "feat_flag",
      [QUOTA]: "feat_quota",
      [SEATS]: "feat_seats",
    };

    const granted = (
      featureId: string,
      type: "flag" | "quota" | "capacity",
      terms: Partial<PlanDetailResponse["features"][number]> = {}
    ) =>
      ({
        feature_id: featureId,
        type,
        is_enabled: true,
        limit_value: type === "flag" ? null : 10,
        reset_period: type === "quota" ? "month" : "none",
        enforcement: type === "flag" ? null : "hard",
        ...terms,
      }) as PlanDetailResponse["features"][number];

    const fp = (type: "flag" | "quota" | "capacity", limit: number | null = 10) => {
      const body = toFlexpriceEntitlement(
        type,
        {
          is_enabled: true,
          limit_value: type === "flag" ? null : limit,
          reset_period: type === "quota" ? "month" : "none",
          enforcement: type === "flag" ? null : "hard",
        },
        "MONTHLY"
      );
      return entitlementFingerprint(body ?? {});
    };
    const quotaBody = (limit: number) => ({
      plan_id: "plan_1",
      feature_id: "feat_quota",
      feature_type: "metered",
      is_enabled: true,
      usage_limit: limit,
      usage_reset_period: "MONTHLY",
      is_soft_limit: false,
    });
    const conflict = () => new FlexpriceRejectedError("Flexprice responded 409", 409);
    const synced = (entitlements: Record<string, unknown>) => ({
      planId: "plan_1",
      priceId: "price_1",
      priceFingerprint: FP,
      entitlements,
    });

    beforeEach(() => {
      flexpriceIdOf.mockImplementation(async (_type: string, id: string) => flexIds[id]);
      let n = 0;
      client.createEntitlement.mockImplementation(async () => ({ id: `ent_${++n}` }));
      client.updateEntitlement.mockImplementation(async (_k: string, id: string) => ({ id }));
      client.deleteEntitlement.mockResolvedValue(undefined);
    });

    it("creates entitlements for granted features", async () => {
      planService.findOne.mockResolvedValue(
        plan({
          features: [
            granted(FLAG, "flag"),
            granted(QUOTA, "quota", { limit_value: null, enforcement: "soft" }),
            granted(SEATS, "capacity", { is_enabled: false }),
          ],
        })
      );
      const result = await syncer.sync(ctx());
      expect(flexpriceIdOf).toHaveBeenCalledWith("feature", FLAG);
      expect(client.createEntitlement).toHaveBeenCalledTimes(2);
      expect(client.createEntitlement).toHaveBeenNthCalledWith(1, "k", {
        plan_id: "plan_1",
        feature_id: "feat_flag",
        feature_type: "boolean",
        is_enabled: true,
      });
      expect(client.createEntitlement).toHaveBeenNthCalledWith(2, "k", {
        plan_id: "plan_1",
        feature_id: "feat_quota",
        feature_type: "metered",
        is_enabled: true,
        usage_limit: null,
        usage_reset_period: "MONTHLY",
        is_soft_limit: true,
      });
      expect(result.meta.entitlements).toEqual({
        [FLAG]: { id: "ent_1", fingerprint: fp("flag") },
        [QUOTA]: {
          id: "ent_2",
          fingerprint: entitlementFingerprint({
            feature_type: "metered",
            is_enabled: true,
            usage_limit: null,
            usage_reset_period: "MONTHLY",
            is_soft_limit: true,
          }),
        },
      });
      // Each create is saved before the next call.
      expect(lastSaved().meta.entitlements).toEqual(result.meta.entitlements);
    });

    it("defers with ParentNotSyncedError when a feature has no flexprice id and makes no entitlement calls", async () => {
      planService.findOne.mockResolvedValue(
        plan({ features: [granted(FLAG, "flag"), granted(GONE, "quota")] })
      );
      await expect(syncer.sync(ctx("plan_1", synced({})))).rejects.toEqual(
        new ParentNotSyncedError("feature", GONE)
      );
      expect(client.createEntitlement).not.toHaveBeenCalled();
      expect(client.updateEntitlement).not.toHaveBeenCalled();
      expect(client.deleteEntitlement).not.toHaveBeenCalled();
    });

    it("fails an unlimited capacity with UnsupportedMappingError before any call", async () => {
      planService.findOne.mockResolvedValue(
        plan({ features: [granted(SEATS, "capacity", { limit_value: null })] })
      );
      await expect(syncer.sync(ctx())).rejects.toEqual(
        new UnsupportedMappingError("unsupported unlimited capacity")
      );
      expect(client.findPlan).not.toHaveBeenCalled();
    });

    it("deletes the entitlement of a removed feature", async () => {
      planService.findOne.mockResolvedValue(
        plan({ features: [granted(FLAG, "flag", { is_enabled: false })] })
      );
      const meta = synced({
        [GONE]: { id: "ent_gone", fingerprint: fp("quota") },
        [FLAG]: { id: "ent_flag", fingerprint: fp("flag") },
      });
      const result = await syncer.sync(ctx("plan_1", meta));
      expect(client.deleteEntitlement).toHaveBeenCalledTimes(2);
      expect(client.deleteEntitlement).toHaveBeenCalledWith("k", "ent_gone");
      expect(client.deleteEntitlement).toHaveBeenCalledWith("k", "ent_flag");
      expect(result.meta.entitlements).toEqual({});
      expect(lastSaved().meta.entitlements).toEqual({});
    });

    it("an entitlement already gone in Flexprice (404) counts as deleted", async () => {
      client.deleteEntitlement.mockRejectedValue(new FlexpriceRejectedError("not found", 404));
      const meta = synced({ [GONE]: { id: "ent_gone", fingerprint: fp("quota") } });
      await expect(syncer.sync(ctx("plan_1", meta))).resolves.toMatchObject({
        meta: { entitlements: {} },
      });
    });

    it("a delete rejected for another reason is not swallowed", async () => {
      client.deleteEntitlement.mockRejectedValue(new FlexpriceRejectedError("bad", 400));
      const meta = synced({ [GONE]: { id: "ent_gone", fingerprint: fp("quota") } });
      await expect(syncer.sync(ctx("plan_1", meta))).rejects.toBeInstanceOf(FlexpriceRejectedError);
    });

    it("updates only entitlements whose fingerprint changed", async () => {
      planService.findOne.mockResolvedValue(
        plan({
          features: [granted(FLAG, "flag"), granted(SEATS, "capacity", { limit_value: 20 })],
        })
      );
      const meta = synced({
        [FLAG]: { id: "ent_flag", fingerprint: fp("flag") },
        [SEATS]: { id: "ent_seats", fingerprint: fp("capacity", 10) },
      });
      const result = await syncer.sync(ctx("plan_1", meta));
      expect(client.updateEntitlement).toHaveBeenCalledExactlyOnceWith("k", "ent_seats", {
        is_enabled: true,
        static_value: "20",
      });
      expect(client.createEntitlement).not.toHaveBeenCalled();
      expect(client.deleteEntitlement).not.toHaveBeenCalled();
      expect(result.meta.entitlements).toEqual({
        [FLAG]: { id: "ent_flag", fingerprint: fp("flag") },
        [SEATS]: { id: "ent_seats", fingerprint: fp("capacity", 20) },
      });
    });

    it("replaces a changed metered entitlement: delete, then create", async () => {
      planService.findOne.mockResolvedValue(
        plan({ features: [granted(QUOTA, "quota", { limit_value: 20 })] })
      );
      const order: string[] = [];
      client.deleteEntitlement.mockImplementation(async () => {
        order.push("delete");
      });
      client.createEntitlement.mockImplementation(async () => {
        order.push("create");
        return { id: "ent_new" };
      });
      const meta = synced({ [QUOTA]: { id: "ent_old", fingerprint: fp("quota", 10) } });
      const result = await syncer.sync(ctx("plan_1", meta));
      expect(order).toEqual(["delete", "create"]);
      expect(client.deleteEntitlement).toHaveBeenCalledWith("k", "ent_old");
      expect(client.createEntitlement).toHaveBeenCalledExactlyOnceWith("k", quotaBody(20));
      expect(client.updateEntitlement).not.toHaveBeenCalled();
      expect(result.meta.entitlements).toEqual({
        [QUOTA]: { id: "ent_new", fingerprint: fp("quota", 20) },
      });
    });

    it("a retry after one create succeeded and the next failed creates only the missing one", async () => {
      planService.findOne.mockResolvedValue(
        plan({ features: [granted(FLAG, "flag"), granted(SEATS, "capacity")] })
      );
      client.createEntitlement
        .mockResolvedValueOnce({ id: "ent_flag" })
        .mockRejectedValueOnce(new FlexpriceTransientError("boom"));
      await expect(syncer.sync(ctx())).rejects.toBeInstanceOf(FlexpriceTransientError);
      const saved = lastSaved();
      expect(saved.meta.entitlements).toEqual({
        [FLAG]: { id: "ent_flag", fingerprint: fp("flag") },
      });

      vi.clearAllMocks();
      client.createEntitlement.mockResolvedValue({ id: "ent_seats" });
      const result = await syncer.sync(ctx(saved.flexpriceId, saved.meta));
      expect(client.createEntitlement).toHaveBeenCalledExactlyOnceWith("k", {
        plan_id: "plan_1",
        feature_id: "feat_seats",
        feature_type: "static",
        is_enabled: true,
        static_value: "10",
      });
      expect(result.meta.entitlements).toEqual({
        [FLAG]: { id: "ent_flag", fingerprint: fp("flag") },
        [SEATS]: { id: "ent_seats", fingerprint: fp("capacity") },
      });
    });

    describe("a create answered 409 (the entitlement exists, its id was never saved)", () => {
      it("adopts a static one by updating it to the desired terms", async () => {
        planService.findOne.mockResolvedValue(
          plan({ features: [granted(SEATS, "capacity", { limit_value: 20 })] })
        );
        client.createEntitlement.mockRejectedValue(conflict());
        client.listPlanEntitlements.mockResolvedValue([
          { id: "ent_other", feature_id: "feat_flag" },
          { id: "ent_orphan", feature_id: "feat_seats" },
        ]);
        const result = await syncer.sync(ctx("plan_1", synced({})));
        expect(client.listPlanEntitlements).toHaveBeenCalledWith("k", "plan_1");
        expect(client.updateEntitlement).toHaveBeenCalledExactlyOnceWith("k", "ent_orphan", {
          is_enabled: true,
          static_value: "20",
        });
        expect(client.deleteEntitlement).not.toHaveBeenCalled();
        const expected = { [SEATS]: { id: "ent_orphan", fingerprint: fp("capacity", 20) } };
        expect(result.meta.entitlements).toEqual(expected);
        expect(lastSaved().meta.entitlements).toEqual(expected);
      });

      it("adopts a metered one by deleting and recreating it", async () => {
        planService.findOne.mockResolvedValue(
          plan({ features: [granted(QUOTA, "quota", { limit_value: 20 })] })
        );
        const order: string[] = [];
        client.createEntitlement
          .mockImplementationOnce(async () => {
            order.push("create");
            throw conflict();
          })
          .mockImplementationOnce(async () => {
            order.push("create");
            return { id: "ent_new" };
          });
        client.listPlanEntitlements.mockImplementation(async () => {
          order.push("list");
          return [{ id: "ent_orphan", feature_id: "feat_quota" }];
        });
        client.deleteEntitlement.mockImplementation(async () => {
          order.push("delete");
        });
        const result = await syncer.sync(ctx("plan_1", synced({})));
        expect(order).toEqual(["create", "list", "delete", "create"]);
        expect(client.deleteEntitlement).toHaveBeenCalledExactlyOnceWith("k", "ent_orphan");
        expect(client.createEntitlement).toHaveBeenNthCalledWith(2, "k", quotaBody(20));
        expect(client.updateEntitlement).not.toHaveBeenCalled();
        expect(result.meta.entitlements).toEqual({
          [QUOTA]: { id: "ent_new", fingerprint: fp("quota", 20) },
        });
      });

      it("rethrows the 409 when no entitlement of the plan has that feature", async () => {
        planService.findOne.mockResolvedValue(plan({ features: [granted(SEATS, "capacity")] }));
        const error = conflict();
        client.createEntitlement.mockRejectedValue(error);
        client.listPlanEntitlements.mockResolvedValue([
          { id: "ent_other", feature_id: "feat_flag" },
        ]);
        await expect(syncer.sync(ctx("plan_1", synced({})))).rejects.toBe(error);
        expect(client.updateEntitlement).not.toHaveBeenCalled();
        expect(client.deleteEntitlement).not.toHaveBeenCalled();
      });
    });
  });
});
