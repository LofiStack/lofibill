import type { PlanDetailResponse } from "@lofibill/contract/staff";

import type { FlexpriceSync } from "@/database/types/flexprice-sync.table.js";
import type { Subscription } from "@/database/types/subscription.table.js";
import type { FlexpriceClient } from "@/modules/flexprice/flexprice.client.js";
import { FlexpriceRejectedError } from "@/modules/flexprice/flexprice.errors.js";
import { priceFingerprint } from "@/modules/flexprice/mappers/price.js";
import {
  ParentNotSyncedError,
  type SyncContext,
  UnsupportedMappingError,
} from "@/modules/flexprice/syncer.js";
import type { PlanService } from "@/modules/plan/plan.service.js";
import type { SubscriptionService } from "@/modules/subscription/subscription.service.js";

import { SubscriptionSyncer } from "./subscription.syncer.js";

const TENANT = "0197e0a8-0000-7000-8000-000000000001";
const ACCOUNT_ID = "0197e0a8-0000-7000-8000-000000000002";
const PLAN_ID = "0197e0a8-0000-7000-8000-000000000003";
const ID = "0197e0a8-0000-7000-8000-000000000004";

const terms: Pick<
  Subscription,
  "currency" | "amount" | "billing_interval" | "interval_count" | "trial_days"
> = {
  currency: "USD",
  amount: 2900,
  billing_interval: "month",
  interval_count: 3,
  trial_days: 14,
};

const plan = (overrides: Partial<PlanDetailResponse> = {}) =>
  ({ id: PLAN_ID, ...terms, ...overrides }) as PlanDetailResponse;

const planRow = (
  heldTerms: Partial<typeof terms> = {},
  overrides: Partial<FlexpriceSync> = {}
): FlexpriceSync =>
  ({
    entity_type: "plan",
    entity_id: PLAN_ID,
    status: "synced",
    flexprice_id: "plan_1",
    meta: { priceId: "price_1", priceFingerprint: priceFingerprint({ ...terms, ...heldTerms }) },
    ...overrides,
  }) as FlexpriceSync;

const createBody = {
  customer_id: "cust_1",
  plan_id: "plan_1",
  lookup_key: ID,
  currency: "usd",
  billing_period: "QUARTERLY",
  billing_period_count: 1,
  billing_cycle: "anniversary",
  start_date: "2026-12-24T10:00:00.000Z",
  trial_period_days: 14,
  collection_method: "send_invoice",
  payment_behavior: "default_active",
  include_price_ids: ["price_1"],
};

describe("SubscriptionSyncer", () => {
  const subscriptionService = { findRow: vi.fn() };
  const planService = { findOne: vi.fn() };
  const client = { findSubscription: vi.fn(), createSubscription: vi.fn() };
  const flexpriceIdOf = vi.fn();
  const syncRowOf = vi.fn();
  const syncer = new SubscriptionSyncer(
    subscriptionService as unknown as SubscriptionService,
    planService as unknown as PlanService
  );
  const ctx = (overrides: Partial<FlexpriceSync> = {}): SyncContext => ({
    row: {
      tenant_id: TENANT,
      entity_type: "subscription",
      entity_id: ID,
      flexprice_id: null,
      meta: {},
      ...overrides,
    } as FlexpriceSync,
    apiKey: "k",
    client: client as unknown as FlexpriceClient,
    flexpriceIdOf,
    syncRowOf,
    checkpoint: vi.fn(),
  });
  const subscription = (overrides: Partial<Subscription> = {}) =>
    ({
      id: ID,
      tenant_id: TENANT,
      account_id: ACCOUNT_ID,
      plan_id: PLAN_ID,
      ...terms,
      started_at: new Date("2026-12-24T10:00:00Z"),
      ...overrides,
    }) as Subscription;

  const expectNoClientCall = () => {
    expect(client.findSubscription).not.toHaveBeenCalled();
    expect(client.createSubscription).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    vi.resetAllMocks();
    subscriptionService.findRow.mockResolvedValue(subscription());
    planService.findOne.mockResolvedValue(plan());
    flexpriceIdOf.mockResolvedValue("cust_1");
    syncRowOf.mockResolvedValue(planRow());
    client.findSubscription.mockResolvedValue(undefined);
    client.createSubscription.mockResolvedValue({ id: "sub_1" });
  });

  it("does nothing for a subscription already in Flexprice", async () => {
    await expect(syncer.sync(ctx({ flexprice_id: "sub_1", meta: { a: 1 } }))).resolves.toEqual({
      flexpriceId: "sub_1",
      meta: { a: 1 },
    });
    expectNoClientCall();
  });

  it("defers while the customer has no Flexprice id", async () => {
    flexpriceIdOf.mockResolvedValue(undefined);
    await expect(syncer.sync(ctx())).rejects.toEqual(
      new ParentNotSyncedError("account", ACCOUNT_ID)
    );
    expect(flexpriceIdOf).toHaveBeenCalledWith("account", ACCOUNT_ID);
    expectNoClientCall();
  });

  it("defers while the plan is pending", async () => {
    syncRowOf.mockResolvedValue(planRow({}, { status: "pending" }));
    await expect(syncer.sync(ctx())).rejects.toEqual(new ParentNotSyncedError("plan", PLAN_ID));
    expect(syncRowOf).toHaveBeenCalledWith("plan", PLAN_ID);
    expectNoClientCall();
  });

  it.each([
    ["has no row", undefined],
    ["has no Flexprice id", planRow({}, { flexprice_id: null })],
    ["has no price", planRow({}, { meta: { priceFingerprint: priceFingerprint(terms) } })],
    ["has no price fingerprint", planRow({}, { meta: { priceId: "price_1" } })],
  ])("defers while the plan %s", async (_case, row) => {
    syncRowOf.mockResolvedValue(row);
    await expect(syncer.sync(ctx())).rejects.toEqual(new ParentNotSyncedError("plan", PLAN_ID));
    expectNoClientCall();
  });

  it("fails when the plan's billing period changed", async () => {
    planService.findOne.mockResolvedValue(plan({ interval_count: 1 }));
    await expect(syncer.sync(ctx())).rejects.toEqual(
      new UnsupportedMappingError(
        "the plan's billing period changed before this subscription synced"
      )
    );
    expect(planService.findOne).toHaveBeenCalledWith(TENANT, PLAN_ID);
    expectNoClientCall();
  });

  // Before looking at the parents: a plan on the same interval fails its own sync, which would hide
  // the reason behind "parent plan failed".
  it("fails on its own unsupported interval, whatever state the plan is in", async () => {
    const biweekly = { billing_interval: "week", interval_count: 2 } as const;
    subscriptionService.findRow.mockResolvedValue(subscription(biweekly));
    planService.findOne.mockResolvedValue(plan(biweekly));
    syncRowOf.mockResolvedValue(planRow(biweekly, { status: "failed", flexprice_id: null }));
    await expect(syncer.sync(ctx())).rejects.toEqual(
      new UnsupportedMappingError("unsupported billing interval: 2 week")
    );
    expectNoClientCall();
  });

  it("fails on an unsupported currency", async () => {
    subscriptionService.findRow.mockResolvedValue(subscription({ currency: "XXX" }));
    await expect(syncer.sync(ctx())).rejects.toEqual(
      new UnsupportedMappingError("unsupported currency: XXX")
    );
    expectNoClientCall();
  });

  it("defers when the price Flexprice holds has another billing period than the plan now", async () => {
    // The plan was edited from yearly to monthly after its sync row was read.
    const monthly = { billing_interval: "month", interval_count: 1 } as const;
    subscriptionService.findRow.mockResolvedValue(subscription(monthly));
    planService.findOne.mockResolvedValue(plan(monthly));
    syncRowOf.mockResolvedValue(planRow({ billing_interval: "year", interval_count: 1 }));
    await expect(syncer.sync(ctx())).rejects.toEqual(new ParentNotSyncedError("plan", PLAN_ID));
    expectNoClientCall();
  });

  it("reads the plan's sync row before the plan", async () => {
    await syncer.sync(ctx());
    expect(syncRowOf).toHaveBeenCalledBefore(planService.findOne);
  });

  it("adopts the subscription an earlier attempt created", async () => {
    client.findSubscription.mockResolvedValue({ id: "sub_9" });
    await expect(syncer.sync(ctx())).resolves.toEqual({ flexpriceId: "sub_9", meta: {} });
    expect(client.findSubscription).toHaveBeenCalledWith("k", ID);
    expect(client.createSubscription).not.toHaveBeenCalled();
  });

  // The exact body: an override_line_items here would fail the match.
  it("sends no override when the price is unchanged", async () => {
    await expect(syncer.sync(ctx())).resolves.toEqual({ flexpriceId: "sub_1", meta: {} });
    expect(subscriptionService.findRow).toHaveBeenCalledWith(TENANT, ID);
    expect(client.createSubscription).toHaveBeenCalledExactlyOnceWith("k", createBody);
  });

  it.each([
    ["is syncing again", planRow({}, { status: "pending" })],
    ["has another price", planRow({}, { meta: { ...planRow().meta, priceId: "price_2" } })],
  ])("defers when Flexprice rejects the price and the plan %s", async (_case, reread) => {
    syncRowOf.mockResolvedValueOnce(planRow()).mockResolvedValueOnce(reread);
    client.createSubscription.mockRejectedValue(new FlexpriceRejectedError("price ended", 400));
    await expect(syncer.sync(ctx())).rejects.toEqual(new ParentNotSyncedError("plan", PLAN_ID));
  });

  it("rethrows a 400 when the plan still holds the price", async () => {
    const rejected = new FlexpriceRejectedError("bad request", 400);
    client.createSubscription.mockRejectedValue(rejected);
    await expect(syncer.sync(ctx())).rejects.toBe(rejected);
    expect(syncRowOf).toHaveBeenCalledTimes(2);
  });

  it("rethrows other rejections without looking at the plan again", async () => {
    const rejected = new FlexpriceRejectedError("not found", 404);
    client.createSubscription.mockRejectedValue(rejected);
    await expect(syncer.sync(ctx())).rejects.toBe(rejected);
    expect(syncRowOf).toHaveBeenCalledTimes(1);
  });

  it("sends a zero trial, which would otherwise be inherited from the price", async () => {
    subscriptionService.findRow.mockResolvedValue(subscription({ trial_days: 0 }));
    await syncer.sync(ctx());
    expect(client.createSubscription).toHaveBeenCalledWith(
      "k",
      expect.objectContaining({ trial_period_days: 0 })
    );
  });

  it("bills the signed-up price after the plan's price changed", async () => {
    syncRowOf.mockResolvedValue(planRow({ amount: 3900 }));
    planService.findOne.mockResolvedValue(plan({ amount: 3900 }));
    await syncer.sync(ctx());
    expect(client.createSubscription).toHaveBeenCalledWith("k", {
      ...createBody,
      override_line_items: [{ price_id: "price_1", amount: "29.00" }],
    });
  });

  it("bills the signed-up price when only the plan, not yet Flexprice, is back at it", async () => {
    // The plan was edited from 3900 to 2900 after its sync row was read: price_1 still bills 3900.
    syncRowOf.mockResolvedValue(planRow({ amount: 3900 }));
    planService.findOne.mockResolvedValue(plan({ amount: 2900 }));
    await syncer.sync(ctx());
    expect(client.createSubscription).toHaveBeenCalledWith("k", {
      ...createBody,
      override_line_items: [{ price_id: "price_1", amount: "29.00" }],
    });
  });
});
