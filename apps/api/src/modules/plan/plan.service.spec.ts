import type { Queue } from "bullmq";
import { DatabaseError } from "pg";

import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
import type { DatabaseService } from "@/database/database.service.js";
import type { Feature } from "@/database/types/feature.table.js";
import type { Plan } from "@/database/types/plan.table.js";
import type { FeatureService } from "@/modules/feature/feature.service.js";
import type { FlexpriceSyncRepository } from "@/modules/flexprice-sync/flexprice-sync.repository.js";
import { FlexpriceSyncService } from "@/modules/flexprice-sync/flexprice-sync.service.js";
import type { TenantService } from "@/modules/tenant/tenant.service.js";

import type { CreatePlan } from "./plan.dto.js";
import type { PlanRepository } from "./plan.repository.js";
import { PlanService } from "./plan.service.js";
import type { PlanFeatureRepository, PlanFeatureWithFeature } from "./plan-feature.repository.js";

const TENANT = "0197e0a8-0000-7000-8000-000000000001";
const PLAN = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e";
const QUOTA = "0197e0a8-0000-7000-8000-00000000000a";
const FLAG = "0197e0a8-0000-7000-8000-00000000000b";
const NOW = new Date("2026-12-07T10:00:00Z");

const plan = (overrides: Partial<Plan> = {}): Plan => ({
  id: PLAN,
  tenant_id: TENANT,
  code: "pro",
  name: "Pro",
  description: null,
  currency: "USD",
  amount: 2900,
  billing_interval: "month",
  interval_count: 1,
  trial_days: 0,
  status: "Active",
  archived_at: null,
  created_at: NOW,
  updated_at: NOW,
  ...overrides,
});

const feature = (overrides: Partial<Feature> = {}): Feature => ({
  id: QUOTA,
  tenant_id: TENANT,
  key: "api_calls",
  name: "API calls",
  description: null,
  type: "quota",
  unit: "request",
  status: "Active",
  archived_at: null,
  created_at: NOW,
  updated_at: NOW,
  ...overrides,
});
const flag = feature({ id: FLAG, key: "sso", name: "SSO", type: "flag", unit: null });

const entitlementRow = (
  overrides: Partial<PlanFeatureWithFeature> = {}
): PlanFeatureWithFeature => ({
  id: "0197e0a8-0000-7000-8000-0000000000ff",
  tenant_id: TENANT,
  plan_id: PLAN,
  feature_id: QUOTA,
  is_enabled: true,
  limit_value: 100_000,
  reset_period: "month",
  enforcement: "hard",
  created_at: NOW,
  updated_at: NOW,
  key: "api_calls",
  name: "API calls",
  type: "quota",
  ...overrides,
});

const quotaTerms = {
  is_enabled: true,
  limit_value: 100_000,
  reset_period: "month",
  enforcement: "hard",
} as const;
const flagTerms = {
  is_enabled: true,
  limit_value: null,
  reset_period: "none",
  enforcement: null,
} as const;

const input = (features: CreatePlan["features"] = []): CreatePlan => ({
  code: "pro",
  name: "Pro",
  currency: "USD",
  amount: 2900,
  billing_interval: "month",
  interval_count: 1,
  trial_days: 0,
  features,
});

describe("PlanService", () => {
  const trx = { trx: true };
  const planRepository = {
    insert: vi.fn(),
    update: vi.fn(),
    findById: vi.fn(),
    findByIdForUpdate: vi.fn(),
    findByIdForShare: vi.fn(),
    list: vi.fn(),
  };
  const planFeatureRepository = {
    insertMany: vi.fn(),
    upsert: vi.fn(),
    delete: vi.fn(),
    listByPlan: vi.fn(),
    findOne: vi.fn(),
    listByPlans: vi.fn(),
  };
  const featureService = { findForGrant: vi.fn(), exists: vi.fn() };
  const tenantService = { findOne: vi.fn() };
  const db = { withTransaction: vi.fn() };
  const flexpriceSync = { markDirty: vi.fn(), dispatch: vi.fn() };
  const syncRow = { id: "sync-1", version: 1 };
  const service = new PlanService(
    planRepository as unknown as PlanRepository,
    planFeatureRepository as unknown as PlanFeatureRepository,
    featureService as unknown as FeatureService,
    tenantService as unknown as TenantService,
    flexpriceSync as unknown as FlexpriceSyncService,
    db as unknown as DatabaseService
  );

  beforeEach(() => {
    vi.resetAllMocks();
    db.withTransaction.mockImplementation((fn: (trx: unknown) => Promise<unknown>) => fn(trx));
    tenantService.findOne.mockResolvedValue({ id: TENANT });
    planRepository.insert.mockResolvedValue(plan());
    planRepository.findById.mockResolvedValue(plan());
    planRepository.findByIdForUpdate.mockResolvedValue(plan());
    planFeatureRepository.listByPlan.mockResolvedValue([]);
    flexpriceSync.markDirty.mockResolvedValue(syncRow);
    flexpriceSync.dispatch.mockResolvedValue(undefined);
    featureService.findForGrant.mockImplementation(async (_tenantId: string, ids: string[]) =>
      [feature(), flag].filter((f) => ids.includes(f.id))
    );
  });

  describe("flexprice sync", () => {
    const trackOrder = () => {
      const order: string[] = [];
      flexpriceSync.markDirty.mockImplementation(async () => {
        order.push("markDirty");
        return syncRow;
      });
      db.withTransaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => {
        const result = await fn(trx);
        order.push("commit");
        return result;
      });
      flexpriceSync.dispatch.mockImplementation(async () => {
        order.push("dispatch");
      });
      return order;
    };

    it("create and update mark dirty in the transaction and dispatch after it", async () => {
      const order = trackOrder();
      await service.create(TENANT, input());
      expect(flexpriceSync.markDirty).toHaveBeenCalledWith(TENANT, "plan", PLAN, trx);
      expect(flexpriceSync.dispatch).toHaveBeenCalledWith(syncRow);
      expect(order).toEqual(["markDirty", "commit", "dispatch"]);

      order.length = 0;
      vi.clearAllMocks();
      planRepository.update.mockResolvedValue(plan({ amount: 3900 }));
      await service.update(TENANT, PLAN, { amount: 3900 });
      expect(flexpriceSync.markDirty).toHaveBeenCalledWith(TENANT, "plan", PLAN, trx);
      expect(flexpriceSync.dispatch).toHaveBeenCalledWith(syncRow);
      expect(order).toEqual(["markDirty", "commit", "dispatch"]);
    });

    it("upsertEntitlement marks the plan dirty", async () => {
      const order = trackOrder();
      planFeatureRepository.upsert.mockResolvedValue(entitlementRow());
      await service.upsertEntitlement(TENANT, PLAN, QUOTA, quotaTerms);
      expect(flexpriceSync.markDirty).toHaveBeenCalledWith(TENANT, "plan", PLAN, trx);
      expect(flexpriceSync.dispatch).toHaveBeenCalledWith(syncRow);
      expect(order).toEqual(["markDirty", "commit", "dispatch"]);
    });

    it("removeEntitlement marks the plan dirty when it removed one", async () => {
      const order = trackOrder();
      planFeatureRepository.delete.mockResolvedValue(true);
      await service.removeEntitlement(TENANT, PLAN, QUOTA);
      expect(flexpriceSync.markDirty).toHaveBeenCalledWith(TENANT, "plan", PLAN, trx);
      expect(flexpriceSync.dispatch).toHaveBeenCalledWith(syncRow);
      expect(order).toEqual(["markDirty", "commit", "dispatch"]);
    });

    it("removeEntitlement of a missing entitlement does not", async () => {
      planFeatureRepository.delete.mockResolvedValue(false);
      featureService.exists.mockResolvedValue(true);
      await service.removeEntitlement(TENANT, PLAN, QUOTA);
      expect(flexpriceSync.markDirty).not.toHaveBeenCalled();
      expect(flexpriceSync.dispatch).not.toHaveBeenCalled();
    });

    it("an invalid upsertEntitlement does not mark or dispatch", async () => {
      await expect(
        service.upsertEntitlement(TENANT, PLAN, QUOTA, { ...quotaTerms, enforcement: null })
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(flexpriceSync.markDirty).not.toHaveBeenCalled();
      expect(flexpriceSync.dispatch).not.toHaveBeenCalled();
    });

    it("a failed update does not dispatch", async () => {
      planRepository.update.mockResolvedValue(undefined);
      await expect(service.update(TENANT, PLAN, { name: "X" })).rejects.toBeInstanceOf(
        NotFoundException
      );
      expect(flexpriceSync.dispatch).not.toHaveBeenCalled();
    });

    it("archive does not", async () => {
      planRepository.update.mockResolvedValue(plan({ status: "Archived", archived_at: NOW }));
      await service.archive(TENANT, PLAN);
      planRepository.findByIdForUpdate.mockResolvedValue(
        plan({ status: "Archived", archived_at: NOW })
      );
      planRepository.update.mockResolvedValue(plan());
      await service.unarchive(TENANT, PLAN);
      expect(flexpriceSync.markDirty).not.toHaveBeenCalled();
      expect(flexpriceSync.dispatch).not.toHaveBeenCalled();
    });

    it("a failing dispatch does not fail the request", async () => {
      // A real FlexpriceSyncService whose queue rejects: dispatch must swallow it.
      const queue = { add: vi.fn().mockRejectedValue(new Error("ECONNREFUSED")) };
      const real = new FlexpriceSyncService(
        { markDirty: vi.fn().mockResolvedValue(syncRow) } as unknown as FlexpriceSyncRepository,
        queue as unknown as Queue,
        { get: () => true } as unknown as ConfigService<Env, true>
      );
      const failing = new PlanService(
        planRepository as unknown as PlanRepository,
        planFeatureRepository as unknown as PlanFeatureRepository,
        featureService as unknown as FeatureService,
        tenantService as unknown as TenantService,
        real,
        db as unknown as DatabaseService
      );
      await expect(failing.create(TENANT, input())).resolves.toMatchObject({ id: PLAN });
      expect(queue.add).toHaveBeenCalled();
    });
  });

  describe("create", () => {
    it("inserts the plan and its entitlements in one transaction", async () => {
      await service.create(
        TENANT,
        input([
          { feature_id: QUOTA, ...quotaTerms },
          { feature_id: FLAG, ...flagTerms },
        ])
      );

      expect(featureService.findForGrant).toHaveBeenCalledWith(TENANT, [QUOTA, FLAG], trx);
      expect(planRepository.insert).toHaveBeenCalledWith(
        expect.objectContaining({ tenant_id: TENANT, code: "pro", description: null }),
        trx
      );
      expect(planRepository.insert.mock.calls[0]?.[0]).not.toHaveProperty("features");
      expect(planFeatureRepository.insertMany).toHaveBeenCalledWith(
        [
          { feature_id: QUOTA, ...quotaTerms, tenant_id: TENANT, plan_id: PLAN },
          { feature_id: FLAG, ...flagTerms, tenant_id: TENANT, plan_id: PLAN },
        ],
        trx
      );
    });

    it("returns the plan with its entitlements", async () => {
      planFeatureRepository.listByPlan.mockResolvedValue([entitlementRow()]);
      const created = await service.create(TENANT, input([{ feature_id: QUOTA, ...quotaTerms }]));
      expect(created.features).toEqual([
        expect.objectContaining({ key: "api_calls", type: "quota", limit_value: 100_000 }),
      ]);
    });

    it("404s for an unknown tenant without opening a transaction", async () => {
      tenantService.findOne.mockRejectedValue(new NotFoundException());
      await expect(service.create(TENANT, input())).rejects.toBeInstanceOf(NotFoundException);
      expect(db.withTransaction).not.toHaveBeenCalled();
    });

    it("400s for a feature that isn't in the tenant", async () => {
      featureService.findForGrant.mockResolvedValue([]);
      await expect(
        service.create(TENANT, input([{ feature_id: QUOTA, ...quotaTerms }]))
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(planRepository.insert).not.toHaveBeenCalled();
    });

    it("409s for an archived feature", async () => {
      featureService.findForGrant.mockResolvedValue([
        feature({ status: "Archived", archived_at: NOW }),
      ]);
      await expect(
        service.create(TENANT, input([{ feature_id: QUOTA, ...quotaTerms }]))
      ).rejects.toBeInstanceOf(ConflictException);
      expect(planRepository.insert).not.toHaveBeenCalled();
    });

    it("400s for terms that don't fit the feature's type, naming the feature", async () => {
      const error = await service
        .create(TENANT, input([{ feature_id: FLAG, ...flagTerms, limit_value: 5 }]))
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify((error as BadRequestException).getResponse())).toContain("sso:");
      expect(planRepository.insert).not.toHaveBeenCalled();
    });

    it("turns a duplicate code into a 409", async () => {
      const duplicate = new DatabaseError("duplicate key", 0, "error");
      duplicate.code = "23505";
      duplicate.constraint = "plan_tenant_id_code_key";
      planRepository.insert.mockRejectedValue(duplicate);
      await expect(service.create(TENANT, input())).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe("listCatalog", () => {
    const SECOND = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9f";
    const EXTRA = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8da0";

    it("listCatalog returns active plans with their entitlements", async () => {
      planRepository.list.mockResolvedValue([plan(), plan({ id: SECOND, code: "team" })]);
      planFeatureRepository.listByPlans.mockResolvedValue([
        entitlementRow(),
        entitlementRow({ plan_id: SECOND, key: "sso", name: "SSO", type: "flag", ...flagTerms }),
      ]);

      const result = await service.listCatalog(TENANT, { limit: 20 });

      expect(planRepository.list).toHaveBeenCalledWith({
        tenantId: TENANT,
        status: "Active",
        limit: 21,
        cursor: undefined,
      });
      expect(result.data.map((p) => p.features.map((f) => f.key))).toEqual([
        ["api_calls"],
        ["sso"],
      ]);
      expect(result.data[0]).not.toHaveProperty("tenant_id");
      expect(result.data[0]).not.toHaveProperty("status");
      expect(result.next_cursor).toBeNull();
    });

    it("listCatalog reads entitlements once for the page", async () => {
      planRepository.list.mockResolvedValue([plan(), plan({ id: SECOND }), plan({ id: EXTRA })]);
      planFeatureRepository.listByPlans.mockResolvedValue([]);

      const result = await service.listCatalog(TENANT, { limit: 2 });

      expect(planFeatureRepository.listByPlans).toHaveBeenCalledExactlyOnceWith(TENANT, [
        PLAN,
        SECOND,
      ]);
      expect(result.data).toHaveLength(2);
      expect(result.next_cursor).toBe(SECOND);
    });
  });

  describe("findOne", () => {
    it("404s for a plan that isn't in the tenant", async () => {
      planRepository.findById.mockResolvedValue(undefined);
      await expect(service.findOne(TENANT, PLAN)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("update", () => {
    it("locks the plan, then updates it", async () => {
      planRepository.update.mockResolvedValue(plan({ amount: 3900 }));
      await expect(service.update(TENANT, PLAN, { amount: 3900 })).resolves.toMatchObject({
        amount: 3900,
      });
      expect(planRepository.findByIdForUpdate).toHaveBeenCalledWith(TENANT, PLAN, trx);
      expect(planRepository.update).toHaveBeenCalledWith(TENANT, PLAN, { amount: 3900 }, trx);
    });

    it("409s for an archived plan", async () => {
      planRepository.findByIdForUpdate.mockResolvedValue(
        plan({ status: "Archived", archived_at: NOW })
      );
      await expect(service.update(TENANT, PLAN, { amount: 1 })).rejects.toBeInstanceOf(
        ConflictException
      );
      expect(planRepository.update).not.toHaveBeenCalled();
    });

    it("404s for an unknown plan", async () => {
      planRepository.findByIdForUpdate.mockResolvedValue(undefined);
      await expect(service.update(TENANT, PLAN, { amount: 1 })).rejects.toBeInstanceOf(
        NotFoundException
      );
    });
  });

  describe("archive and unarchive", () => {
    it("archives with a timestamp", async () => {
      planRepository.update.mockResolvedValue(plan({ status: "Archived", archived_at: NOW }));
      await expect(service.archive(TENANT, PLAN)).resolves.toMatchObject({ status: "Archived" });
      expect(planRepository.update).toHaveBeenCalledWith(
        TENANT,
        PLAN,
        { status: "Archived", archived_at: expect.any(Date) },
        trx
      );
    });

    it("is idempotent", async () => {
      planRepository.findByIdForUpdate.mockResolvedValue(
        plan({ status: "Archived", archived_at: NOW })
      );
      await expect(service.archive(TENANT, PLAN)).resolves.toMatchObject({ status: "Archived" });
      expect(planRepository.update).not.toHaveBeenCalled();
    });

    it("unarchives by clearing archived_at", async () => {
      planRepository.findByIdForUpdate.mockResolvedValue(
        plan({ status: "Archived", archived_at: NOW })
      );
      planRepository.update.mockResolvedValue(plan());
      await service.unarchive(TENANT, PLAN);
      expect(planRepository.update).toHaveBeenCalledWith(
        TENANT,
        PLAN,
        { status: "Active", archived_at: null },
        trx
      );
    });
  });

  describe("upsertEntitlement", () => {
    it("upserts terms that fit the feature and returns them with the feature's key", async () => {
      planFeatureRepository.upsert.mockResolvedValue(entitlementRow());
      const result = await service.upsertEntitlement(TENANT, PLAN, QUOTA, quotaTerms);
      expect(planFeatureRepository.upsert).toHaveBeenCalledWith(
        { ...quotaTerms, tenant_id: TENANT, plan_id: PLAN, feature_id: QUOTA },
        trx
      );
      expect(result).toMatchObject({ feature_id: QUOTA, key: "api_calls", type: "quota" });
    });

    it.each([
      ["a flag with a limit", FLAG, { ...flagTerms, limit_value: 1 }],
      ["a flag with an enforcement", FLAG, { ...flagTerms, enforcement: "hard" as const }],
      ["a quota that never resets", QUOTA, { ...quotaTerms, reset_period: "none" as const }],
      ["a quota without an enforcement", QUOTA, { ...quotaTerms, enforcement: null }],
    ])("400s for %s", async (_name, featureId, terms) => {
      await expect(
        service.upsertEntitlement(TENANT, PLAN, featureId, terms)
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(planFeatureRepository.upsert).not.toHaveBeenCalled();
    });

    it("409s for an archived plan", async () => {
      planRepository.findByIdForUpdate.mockResolvedValue(
        plan({ status: "Archived", archived_at: NOW })
      );
      await expect(
        service.upsertEntitlement(TENANT, PLAN, QUOTA, quotaTerms)
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it("409s for an archived feature", async () => {
      featureService.findForGrant.mockResolvedValue([
        feature({ status: "Archived", archived_at: NOW }),
      ]);
      await expect(
        service.upsertEntitlement(TENANT, PLAN, QUOTA, quotaTerms)
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it("404s for a feature that isn't in the tenant", async () => {
      featureService.findForGrant.mockResolvedValue([]);
      await expect(
        service.upsertEntitlement(TENANT, PLAN, QUOTA, quotaTerms)
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("removeEntitlement", () => {
    it("deletes the entitlement", async () => {
      planFeatureRepository.delete.mockResolvedValue(true);
      await service.removeEntitlement(TENANT, PLAN, QUOTA);
      expect(planFeatureRepository.delete).toHaveBeenCalledWith(TENANT, PLAN, QUOTA, trx);
    });

    it("succeeds when the plan didn't include the feature", async () => {
      planFeatureRepository.delete.mockResolvedValue(false);
      featureService.exists.mockResolvedValue(true);
      await expect(service.removeEntitlement(TENANT, PLAN, QUOTA)).resolves.toBeUndefined();
    });

    it("404s for a feature that isn't in the tenant", async () => {
      planFeatureRepository.delete.mockResolvedValue(false);
      featureService.exists.mockResolvedValue(false);
      await expect(service.removeEntitlement(TENANT, PLAN, QUOTA)).rejects.toBeInstanceOf(
        NotFoundException
      );
    });
  });

  describe("snapshotForSubscription", () => {
    const snapshot = () => service.snapshotForSubscription(TENANT, PLAN, trx as never);

    it("reads the plan under a share lock, then its entitlements in the same transaction", async () => {
      const entitlements = [entitlementRow()];
      planRepository.findByIdForShare.mockResolvedValue(plan());
      planFeatureRepository.listByPlan.mockResolvedValue(entitlements);

      await expect(snapshot()).resolves.toEqual({ plan: plan(), entitlements });
      expect(planRepository.findByIdForShare).toHaveBeenCalledWith(TENANT, PLAN, trx);
      expect(planFeatureRepository.listByPlan).toHaveBeenCalledWith(TENANT, PLAN, trx);
      expect(planRepository.findByIdForShare).toHaveBeenCalledBefore(
        planFeatureRepository.listByPlan
      );
    });

    it("404s for an unknown plan", async () => {
      planRepository.findByIdForShare.mockResolvedValue(undefined);
      await expect(snapshot()).rejects.toThrow(new NotFoundException("Plan not found"));
    });

    it("409s for an archived plan", async () => {
      planRepository.findByIdForShare.mockResolvedValue(
        plan({ status: "Archived", archived_at: NOW })
      );
      await expect(snapshot()).rejects.toThrow(new ConflictException("The plan is archived"));
    });
  });

  describe("getEntitlements", () => {
    it("keys the entitlements by feature key", async () => {
      planFeatureRepository.listByPlan.mockResolvedValue([
        entitlementRow(),
        entitlementRow({
          feature_id: FLAG,
          key: "sso",
          type: "flag",
          limit_value: null,
          reset_period: "none",
          enforcement: null,
        }),
      ]);
      await expect(service.getEntitlements(TENANT, PLAN)).resolves.toEqual({
        api_calls: {
          feature_type: "quota",
          is_enabled: true,
          limit_value: 100_000,
          reset_period: "month",
          enforcement: "hard",
        },
        sso: {
          feature_type: "flag",
          is_enabled: true,
          limit_value: null,
          reset_period: "none",
          enforcement: null,
        },
      });
    });

    it("404s for an unknown plan", async () => {
      planRepository.findById.mockResolvedValue(undefined);
      await expect(service.getEntitlements(TENANT, PLAN)).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
