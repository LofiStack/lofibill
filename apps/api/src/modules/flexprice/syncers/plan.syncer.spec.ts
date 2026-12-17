import type { PlanDetailResponse } from "@lofibill/contract/staff";

import type { FlexpriceSync } from "@/database/types/flexprice-sync.table.js";
import type { FlexpriceClient } from "@/modules/flexprice/flexprice.client.js";
import {
  FlexpriceRejectedError,
  FlexpriceTransientError,
} from "@/modules/flexprice/flexprice.errors.js";
import { priceFingerprint } from "@/modules/flexprice/mappers/price.js";
import { type SyncContext, UnsupportedMappingError } from "@/modules/flexprice/syncer.js";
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
  };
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
    flexpriceIdOf: vi.fn(),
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
      meta: { planId: "plan_1", priceId: "price_1", priceFingerprint: FP, stalePriceIds: [] },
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
      entitlements: { x: 1 },
    };
    await expect(syncer.sync(ctx("plan_1", meta))).resolves.toEqual({
      flexpriceId: "plan_1",
      // Keys owned by others (Task 11's entitlements) survive.
      meta: { ...meta, stalePriceIds: [] },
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
});
