import type { Queue } from "bullmq";
import { DatabaseError } from "pg";

import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
import type { DatabaseService } from "@/database/database.service.js";
import type { Feature } from "@/database/types/feature.table.js";
import type { FlexpriceSyncRepository } from "@/modules/flexprice-sync/flexprice-sync.repository.js";
import { FlexpriceSyncService } from "@/modules/flexprice-sync/flexprice-sync.service.js";
import type { TenantService } from "@/modules/tenant/tenant.service.js";

import type { FeatureRepository } from "./feature.repository.js";
import { FeatureService } from "./feature.service.js";

const TENANT = "0197e0a8-0000-7000-8000-000000000001";
const ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e";

const row = (overrides: Partial<Feature> = {}): Feature => ({
  id: ID,
  tenant_id: TENANT,
  key: "api_calls",
  name: "API calls",
  description: null,
  type: "quota",
  unit: "request",
  status: "Active",
  archived_at: null,
  created_at: new Date("2026-12-06T10:00:00Z"),
  updated_at: new Date("2026-12-06T10:00:00Z"),
  ...overrides,
});

const duplicateKey = () => {
  const error = new DatabaseError("duplicate key", 0, "error");
  error.code = "23505";
  error.constraint = "feature_tenant_id_key_key";
  return error;
};

describe("FeatureService", () => {
  const featureRepository = {
    insert: vi.fn(),
    update: vi.fn(),
    findById: vi.fn(),
    findByIdsForShare: vi.fn(),
    list: vi.fn(),
  };
  const tenantService = { findOne: vi.fn() };
  const flexpriceSync = { markDirty: vi.fn(), dispatch: vi.fn() };
  const db = { withTransaction: vi.fn() };
  const trx = { trx: true };
  const syncRow = { id: "sync-1", version: 1 };
  const service = new FeatureService(
    featureRepository as unknown as FeatureRepository,
    tenantService as unknown as TenantService,
    flexpriceSync as unknown as FlexpriceSyncService,
    db as unknown as DatabaseService
  );

  beforeEach(() => {
    vi.resetAllMocks();
    db.withTransaction.mockImplementation((fn: (t: unknown) => Promise<unknown>) => fn(trx));
    flexpriceSync.markDirty.mockResolvedValue(syncRow);
    flexpriceSync.dispatch.mockResolvedValue(undefined);
    tenantService.findOne.mockResolvedValue({ id: TENANT });
    featureRepository.findById.mockResolvedValue(row());
  });

  describe("flexprice sync", () => {
    it("create marks the feature dirty inside the transaction and dispatches after it", async () => {
      const order: string[] = [];
      featureRepository.insert.mockResolvedValue(row());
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
      await service.create(TENANT, { key: "api_calls", name: "API calls", type: "quota" });
      expect(featureRepository.insert).toHaveBeenCalledWith(expect.anything(), trx);
      expect(flexpriceSync.markDirty).toHaveBeenCalledWith(TENANT, "feature", ID, trx);
      expect(flexpriceSync.dispatch).toHaveBeenCalledWith(syncRow);
      expect(order).toEqual(["markDirty", "commit", "dispatch"]);
    });

    it("update marks dirty", async () => {
      featureRepository.update.mockResolvedValue(row({ name: "New" }));
      await service.update(TENANT, ID, { name: "New" });
      expect(featureRepository.update).toHaveBeenCalledWith(TENANT, ID, { name: "New" }, trx);
      expect(flexpriceSync.markDirty).toHaveBeenCalledWith(TENANT, "feature", ID, trx);
      expect(flexpriceSync.dispatch).toHaveBeenCalledWith(syncRow);
    });

    it("archive does not mark dirty", async () => {
      featureRepository.update.mockResolvedValue(row({ status: "Archived" }));
      await service.archive(TENANT, ID);
      await service.unarchive(TENANT, ID);
      expect(flexpriceSync.markDirty).not.toHaveBeenCalled();
      expect(flexpriceSync.dispatch).not.toHaveBeenCalled();
    });

    it("update of only the unit does not mark dirty", async () => {
      featureRepository.update.mockResolvedValue(row({ unit: "call" }));
      await service.update(TENANT, ID, { unit: "call" });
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
      const failing = new FeatureService(
        featureRepository as unknown as FeatureRepository,
        tenantService as unknown as TenantService,
        real,
        db as unknown as DatabaseService
      );
      featureRepository.insert.mockResolvedValue(row());
      await expect(
        failing.create(TENANT, { key: "api_calls", name: "API calls", type: "quota" })
      ).resolves.toMatchObject({ id: ID });
      expect(queue.add).toHaveBeenCalled();
    });
  });

  describe("create", () => {
    it("inserts the feature in the tenant with nulls for missing optional fields", async () => {
      featureRepository.insert.mockResolvedValue(row({ type: "flag", key: "sso", unit: null }));
      await service.create(TENANT, { key: "sso", name: "SSO", type: "flag" });
      expect(featureRepository.insert).toHaveBeenCalledWith(
        {
          tenant_id: TENANT,
          key: "sso",
          name: "SSO",
          description: null,
          type: "flag",
          unit: null,
          archived_at: null,
        },
        trx
      );
    });

    it("404s for an unknown tenant without inserting", async () => {
      tenantService.findOne.mockRejectedValue(new NotFoundException());
      await expect(
        service.create(TENANT, { key: "sso", name: "SSO", type: "flag" })
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(featureRepository.insert).not.toHaveBeenCalled();
    });

    it("turns a duplicate key into a 409", async () => {
      featureRepository.insert.mockRejectedValue(duplicateKey());
      await expect(
        service.create(TENANT, { key: "sso", name: "SSO", type: "flag" })
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe("update", () => {
    it("updates the fields", async () => {
      featureRepository.update.mockResolvedValue(row({ name: "Requests" }));
      await expect(service.update(TENANT, ID, { name: "Requests" })).resolves.toMatchObject({
        name: "Requests",
      });
      expect(featureRepository.update).toHaveBeenCalledWith(TENANT, ID, { name: "Requests" }, trx);
    });

    it("400s when setting a unit on a flag, but lets it be cleared", async () => {
      featureRepository.findById.mockResolvedValue(row({ type: "flag", unit: null }));
      await expect(service.update(TENANT, ID, { unit: "seat" })).rejects.toBeInstanceOf(
        BadRequestException
      );
      featureRepository.update.mockResolvedValue(row({ type: "flag", unit: null }));
      await expect(service.update(TENANT, ID, { unit: null })).resolves.toBeDefined();
    });

    it("404s for a feature that isn't in the tenant", async () => {
      featureRepository.findById.mockResolvedValue(undefined);
      await expect(service.update(TENANT, ID, { name: "x" })).rejects.toBeInstanceOf(
        NotFoundException
      );
    });
  });

  describe("archive and unarchive", () => {
    it("archives with a timestamp", async () => {
      featureRepository.update.mockResolvedValue(
        row({ status: "Archived", archived_at: new Date() })
      );
      await service.archive(TENANT, ID);
      expect(featureRepository.update).toHaveBeenCalledWith(TENANT, ID, {
        status: "Archived",
        archived_at: expect.any(Date),
      });
    });

    it("does nothing when already archived", async () => {
      featureRepository.findById.mockResolvedValue(
        row({ status: "Archived", archived_at: new Date() })
      );
      await expect(service.archive(TENANT, ID)).resolves.toMatchObject({ status: "Archived" });
      expect(featureRepository.update).not.toHaveBeenCalled();
    });

    it("unarchives by clearing archived_at", async () => {
      featureRepository.findById.mockResolvedValue(
        row({ status: "Archived", archived_at: new Date() })
      );
      featureRepository.update.mockResolvedValue(row());
      await service.unarchive(TENANT, ID);
      expect(featureRepository.update).toHaveBeenCalledWith(TENANT, ID, {
        status: "Active",
        archived_at: null,
      });
    });
  });

  describe("list", () => {
    it("asks for one extra row and sets next_cursor when another page exists", async () => {
      featureRepository.list.mockResolvedValue([row({ id: "a" }), row({ id: "b" })]);
      const page = await service.list({ tenantId: TENANT, limit: 1, status: "Active" });
      expect(featureRepository.list).toHaveBeenCalledWith({
        tenantId: TENANT,
        limit: 2,
        status: "Active",
      });
      expect(page.next_cursor).toBe("a");
    });

    it("404s for an unknown tenant", async () => {
      tenantService.findOne.mockRejectedValue(new NotFoundException());
      await expect(
        service.list({ tenantId: TENANT, limit: 1, status: "Active" })
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
