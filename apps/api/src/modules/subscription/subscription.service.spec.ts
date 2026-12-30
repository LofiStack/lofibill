import { DatabaseError } from "pg";

import { ConflictException, NotFoundException } from "@nestjs/common";

import type { DatabaseService } from "@/database/database.service.js";
import type { Account } from "@/database/types/account.table.js";
import type { Plan } from "@/database/types/plan.table.js";
import type { Subscription } from "@/database/types/subscription.table.js";
import type { AccountService } from "@/modules/account/account.service.js";
import type { FlexpriceSyncService } from "@/modules/flexprice-sync/flexprice-sync.service.js";
import type { PlanService } from "@/modules/plan/plan.service.js";
import type { PlanFeatureWithFeature } from "@/modules/plan/plan-feature.repository.js";

import { toSubscription } from "./subscription.dto.js";
import type { SubscriptionRepository } from "./subscription.repository.js";
import { SubscriptionService } from "./subscription.service.js";

const TENANT = "0197e0a8-0000-7000-8000-000000000001";
const ACCOUNT = "0197e0a8-0000-7000-8000-000000000002";
const PLAN = "0197e0a8-0000-7000-8000-000000000003";
const OTHER = "0197e0a8-0000-7000-8000-000000000004";
const FEATURE = "0197e0a8-0000-7000-8000-000000000005";
const ID = "0197e0a8-0000-7000-8000-000000000006";
const NOW = new Date("2026-12-24T10:00:00Z");
const KEY = "key-1";
const KEY_REUSED = "Idempotency-Key was already used for a different request";

const account = (overrides: Partial<Account> = {}): Account => ({
  id: ACCOUNT,
  tenant_id: TENANT,
  name: "Ada",
  email: "ada@example.com",
  currency: "USD",
  country: null,
  time_zone: null,
  closed_at: null,
  created_at: NOW,
  updated_at: NOW,
  ...overrides,
});

const plan = (overrides: Partial<Plan> = {}): Plan => ({
  id: PLAN,
  tenant_id: TENANT,
  code: "pro",
  name: "Pro",
  description: null,
  currency: "USD",
  amount: 2900,
  billing_interval: "month",
  interval_count: 3,
  trial_days: 14,
  status: "Active",
  archived_at: null,
  created_at: NOW,
  updated_at: NOW,
  ...overrides,
});

const entitlement: PlanFeatureWithFeature = {
  id: "0197e0a8-0000-7000-8000-0000000000ff",
  tenant_id: TENANT,
  plan_id: PLAN,
  feature_id: FEATURE,
  is_enabled: false,
  limit_value: 100_000,
  reset_period: "month",
  enforcement: "hard",
  created_at: NOW,
  updated_at: NOW,
  key: "api_calls",
  name: "API calls",
  type: "quota",
};

const row = (overrides: Partial<Subscription> = {}): Subscription => ({
  id: ID,
  tenant_id: TENANT,
  account_id: ACCOUNT,
  plan_id: PLAN,
  currency: "USD",
  amount: 2900,
  billing_interval: "month",
  interval_count: 3,
  trial_days: 0,
  started_at: NOW,
  trial_ends_at: null,
  canceled_at: null,
  idempotency_key: KEY,
  created_at: NOW,
  updated_at: NOW,
  ...overrides,
});

const SYNC = { id: "0197e0a8-0000-7000-8000-000000000007", version: 1 };

const uniqueViolation = (constraint: string) => {
  const error = new DatabaseError("duplicate key", 0, "error");
  error.code = "23505";
  error.constraint = constraint;
  return error;
};

describe("SubscriptionService", () => {
  const trx = { trx: true };
  const subscriptionRepository = {
    insert: vi.fn(),
    insertEntitlements: vi.fn(),
    findById: vi.fn(),
    findByIdempotencyKey: vi.fn(),
  };
  const accountService = { lockForSubscription: vi.fn() };
  const planService = { snapshotForSubscription: vi.fn() };
  const flexpriceSyncService = { markDirty: vi.fn(), dispatch: vi.fn() };
  const databaseService = { withTransaction: vi.fn() };
  const service = new SubscriptionService(
    subscriptionRepository as unknown as SubscriptionRepository,
    accountService as unknown as AccountService,
    planService as unknown as PlanService,
    flexpriceSyncService as unknown as FlexpriceSyncService,
    databaseService as unknown as DatabaseService
  );

  const create = () => service.create(TENANT, { customer_id: ACCOUNT, plan_id: PLAN }, KEY);

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ now: NOW });
    databaseService.withTransaction.mockImplementation((fn: (trx: unknown) => Promise<unknown>) =>
      fn(trx)
    );
    accountService.lockForSubscription.mockResolvedValue(account());
    planService.snapshotForSubscription.mockResolvedValue({
      plan: plan(),
      entitlements: [entitlement],
    });
    subscriptionRepository.findByIdempotencyKey.mockResolvedValue(undefined);
    subscriptionRepository.insert.mockResolvedValue(row());
    flexpriceSyncService.markDirty.mockResolvedValue(SYNC);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("create", () => {
    it("copies the plan's price terms and entitlements", async () => {
      await expect(create()).resolves.toMatchObject({ id: ID, customer_id: ACCOUNT });

      expect(subscriptionRepository.insert).toHaveBeenCalledWith(
        {
          tenant_id: TENANT,
          account_id: ACCOUNT,
          plan_id: PLAN,
          currency: "USD",
          amount: 2900,
          billing_interval: "month",
          interval_count: 3,
          trial_days: 14,
          started_at: NOW,
          trial_ends_at: new Date("2027-01-07T10:00:00Z"),
          canceled_at: null,
          idempotency_key: KEY,
        },
        trx
      );
      expect(subscriptionRepository.insertEntitlements).toHaveBeenCalledWith(
        [
          {
            tenant_id: TENANT,
            subscription_id: ID,
            feature_id: FEATURE,
            is_enabled: false,
            limit_value: 100_000,
            reset_period: "month",
            enforcement: "hard",
          },
        ],
        trx
      );
    });

    it("queues the Flexprice sync in the transaction and dispatches it after the commit", async () => {
      databaseService.withTransaction.mockImplementation(
        async (fn: (trx: unknown) => Promise<unknown>) => {
          const result = await fn(trx);
          expect(flexpriceSyncService.dispatch).not.toHaveBeenCalled();
          return result;
        }
      );
      await create();
      expect(flexpriceSyncService.markDirty).toHaveBeenCalledExactlyOnceWith(
        TENANT,
        "subscription",
        ID,
        trx
      );
      expect(flexpriceSyncService.dispatch).toHaveBeenCalledExactlyOnceWith(SYNC);
    });

    it("locks the customer before looking up the key, and both before reading the plan", async () => {
      await create();

      expect(accountService.lockForSubscription).toHaveBeenCalledWith(TENANT, ACCOUNT, trx);
      expect(subscriptionRepository.findByIdempotencyKey).toHaveBeenCalledWith(TENANT, KEY, trx);
      expect(planService.snapshotForSubscription).toHaveBeenCalledWith(TENANT, PLAN, trx);
      expect(accountService.lockForSubscription).toHaveBeenCalledBefore(
        subscriptionRepository.findByIdempotencyKey
      );
      expect(subscriptionRepository.findByIdempotencyKey).toHaveBeenCalledBefore(
        planService.snapshotForSubscription
      );
    });

    it("has no trial end when the plan has no trial", async () => {
      planService.snapshotForSubscription.mockResolvedValue({
        plan: plan({ trial_days: 0 }),
        entitlements: [],
      });
      await create();
      expect(subscriptionRepository.insert).toHaveBeenCalledWith(
        expect.objectContaining({ trial_days: 0, trial_ends_at: null }),
        trx
      );
    });

    it("a replay skips the state checks", async () => {
      accountService.lockForSubscription.mockResolvedValue(account({ closed_at: NOW }));
      planService.snapshotForSubscription.mockRejectedValue(
        new ConflictException("The plan is archived")
      );
      subscriptionRepository.findByIdempotencyKey.mockResolvedValue(row());

      await expect(create()).resolves.toMatchObject({ id: ID });
      expect(subscriptionRepository.insert).not.toHaveBeenCalled();
      expect(subscriptionRepository.insertEntitlements).not.toHaveBeenCalled();
      expect(flexpriceSyncService.markDirty).not.toHaveBeenCalled();
      expect(flexpriceSyncService.dispatch).not.toHaveBeenCalled();
    });

    it.each([{ account_id: OTHER }, { plan_id: OTHER }])(
      "409s when the key was used with a different %o",
      async (original) => {
        subscriptionRepository.findByIdempotencyKey.mockResolvedValue(row(original));
        await expect(create()).rejects.toThrow(new ConflictException(KEY_REUSED));
        expect(subscriptionRepository.insert).not.toHaveBeenCalled();
      }
    );

    it("404s for an unknown customer", async () => {
      accountService.lockForSubscription.mockRejectedValue(
        new NotFoundException("Customer not found")
      );
      await expect(create()).rejects.toThrow(new NotFoundException("Customer not found"));
    });

    it("409s for a closed customer", async () => {
      accountService.lockForSubscription.mockResolvedValue(account({ closed_at: NOW }));
      await expect(create()).rejects.toThrow(new ConflictException("The customer is closed"));
      expect(subscriptionRepository.insert).not.toHaveBeenCalled();
    });

    it.each([
      new NotFoundException("Plan not found"),
      new ConflictException("The plan is archived"),
    ])("passes on the plan's %s", async (error) => {
      planService.snapshotForSubscription.mockRejectedValue(error);
      await expect(create()).rejects.toBe(error);
      expect(subscriptionRepository.insert).not.toHaveBeenCalled();
    });

    it("409s when the currencies differ", async () => {
      planService.snapshotForSubscription.mockResolvedValue({
        plan: plan({ currency: "EUR" }),
        entitlements: [],
      });
      await expect(create()).rejects.toThrow(
        new ConflictException("The plan is in EUR but the customer is in USD")
      );
      expect(subscriptionRepository.insert).not.toHaveBeenCalled();
    });

    it.each([
      ["subscription_account_id_live_key", "The customer already has a subscription"],
      ["subscription_tenant_id_idempotency_key_key", KEY_REUSED],
    ])("turns a violation of %s into a 409", async (constraint, message) => {
      subscriptionRepository.insert.mockRejectedValue(uniqueViolation(constraint));
      await expect(create()).rejects.toThrow(new ConflictException(message));
    });

    it("passes on any other database error", async () => {
      const error = uniqueViolation("something_else");
      subscriptionRepository.insert.mockRejectedValue(error);
      await expect(create()).rejects.toBe(error);
    });
  });

  describe("findRow", () => {
    it("returns the tenant's row", async () => {
      subscriptionRepository.findById.mockResolvedValue(row());
      await expect(service.findRow(TENANT, ID)).resolves.toEqual(row());
      expect(subscriptionRepository.findById).toHaveBeenCalledWith(TENANT, ID);
    });

    it("404s when it isn't found in the tenant", async () => {
      subscriptionRepository.findById.mockResolvedValue(undefined);
      await expect(service.findRow(TENANT, ID)).rejects.toThrow(
        new NotFoundException("Subscription not found")
      );
    });
  });
});

describe("toSubscription", () => {
  const trialEnd = new Date("2027-01-07T10:00:00Z");
  const oneSecondBefore = new Date("2027-01-07T09:59:59Z");

  it("maps the account to customer_id and leaves out internal fields", () => {
    expect(toSubscription(row({ trial_ends_at: trialEnd }), NOW)).toEqual({
      id: ID,
      customer_id: ACCOUNT,
      plan_id: PLAN,
      status: "Trialing",
      currency: "USD",
      amount: 2900,
      billing_interval: "month",
      interval_count: 3,
      started_at: "2026-12-24T10:00:00.000Z",
      trial_ends_at: "2027-01-07T10:00:00.000Z",
      canceled_at: null,
      created_at: "2026-12-24T10:00:00.000Z",
    });
  });

  it.each([
    ["Canceled", "canceled during the trial", { canceled_at: NOW, trial_ends_at: trialEnd }, NOW],
    ["Trialing", "one second before the trial ends", { trial_ends_at: trialEnd }, oneSecondBefore],
    ["Active", "exactly at the trial's end", { trial_ends_at: trialEnd }, trialEnd],
    ["Active", "without a trial", { trial_ends_at: null }, NOW],
  ])("is %s %s", (status, _when, overrides, now) => {
    expect(toSubscription(row(overrides), now).status).toBe(status);
  });
});
