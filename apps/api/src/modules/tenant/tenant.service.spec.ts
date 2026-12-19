import { DatabaseError } from "pg";

import { ConflictException, NotFoundException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";

import type { DatabaseService } from "@/database/database.service.js";
import type { TenantPublic } from "@/database/types/tenant.table.js";
import type { FlexpriceSyncService } from "@/modules/flexprice-sync/flexprice-sync.service.js";

import { hashApiKey } from "./api-key.js";
import { TenantRepository } from "./tenant.repository.js";
import { TenantService } from "./tenant.service.js";

const ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e";
const row = (overrides: Partial<TenantPublic> = {}): TenantPublic => ({
  id: ID,
  name: "Acme Inc.",
  created_at: new Date("2026-12-02T10:00:00Z"),
  updated_at: new Date("2026-12-02T10:00:00Z"),
  ...overrides,
});

const duplicateName = () => {
  const error = new DatabaseError("duplicate key", 0, "error");
  error.code = "23505";
  error.constraint = "tenant_name_key";
  return error;
};

describe("TenantService", () => {
  const tenantRepository = {
    insert: vi.fn(),
    findById: vi.fn(),
    list: vi.fn(),
    update: vi.fn(),
    updateApiKeyHashes: vi.fn(),
    setFlexpriceKey: vi.fn(),
    findFlexpriceKey: vi.fn(),
  };
  const TRX = { trx: true };
  const SYNC_ROW = { id: "sync-row" };
  const flexpriceSync = { markDirty: vi.fn(), dispatch: vi.fn() };
  const databaseService = {
    withTransaction: vi.fn(async (fn: (trx: unknown) => unknown) => fn(TRX)),
  };
  const build = (autoProvision: boolean) =>
    new TenantService(
      tenantRepository as unknown as TenantRepository,
      flexpriceSync as unknown as FlexpriceSyncService,
      databaseService as unknown as DatabaseService,
      { get: () => autoProvision } as unknown as ConfigService<never, true>
    );
  const service = build(false);

  beforeEach(() => {
    vi.clearAllMocks();
    tenantRepository.insert.mockResolvedValue(row());
    flexpriceSync.markDirty.mockResolvedValue(SYNC_ROW);
    databaseService.withTransaction.mockImplementation(async (fn) => fn(TRX));
  });

  describe("create with FLEXPRICE_AUTO_PROVISION on", () => {
    it("inserts and marks the tenant row dirty in one transaction, then dispatches it", async () => {
      const created = await build(true).create({ name: "Acme Inc." });
      expect(tenantRepository.insert).toHaveBeenCalledWith(expect.anything(), TRX);
      expect(flexpriceSync.markDirty).toHaveBeenCalledWith(ID, "tenant", ID, TRX);
      expect(flexpriceSync.dispatch).toHaveBeenCalledWith(SYNC_ROW);
      const order = [
        databaseService.withTransaction.mock.invocationCallOrder[0],
        flexpriceSync.dispatch.mock.invocationCallOrder[0],
      ];
      expect(order[0]).toBeLessThan(order[1] ?? 0);
      expect(created.api_key).toMatch(/^lb_/);
    });

    it("leaves no sync row behind when the name is taken", async () => {
      tenantRepository.insert.mockRejectedValue(duplicateName());
      await expect(build(true).create({ name: "Acme Inc." })).rejects.toBeInstanceOf(
        ConflictException
      );
      expect(flexpriceSync.markDirty).not.toHaveBeenCalled();
      expect(flexpriceSync.dispatch).not.toHaveBeenCalled();
    });
  });

  describe("create", () => {
    it("does not touch the sync when auto-provisioning is off", async () => {
      await service.create({ name: "Acme Inc." });
      expect(databaseService.withTransaction).not.toHaveBeenCalled();
      expect(flexpriceSync.markDirty).not.toHaveBeenCalled();
      expect(flexpriceSync.dispatch).not.toHaveBeenCalled();
    });

    it("stores only the hashes of the generated live and sandbox keys", async () => {
      const created = await service.create({ name: "Acme Inc." });

      const [inserted] = tenantRepository.insert.mock.calls[0] ?? [];
      expect(created.api_key).toMatch(/^lb_[A-Za-z0-9_-]{43}$/);
      expect(created.sandbox_api_key).toMatch(/^lb_test_[A-Za-z0-9_-]{43}$/);
      expect(inserted).toEqual({
        name: "Acme Inc.",
        api_key_hash: hashApiKey(created.api_key),
        sandbox_api_key_hash: hashApiKey(created.sandbox_api_key),
      });
      expect(JSON.stringify(inserted)).not.toContain(created.api_key);
      expect(JSON.stringify(inserted)).not.toContain(created.sandbox_api_key);
    });

    it("generates fresh keys for every tenant", async () => {
      const first = await service.create({ name: "A" });
      const second = await service.create({ name: "B" });

      expect(first.api_key).not.toBe(second.api_key);
      expect(first.sandbox_api_key).not.toBe(second.sandbox_api_key);
      expect(first.sandbox_api_key).not.toBe(first.api_key);
    });

    it("returns the tenant with its keys once, but without the hashes", async () => {
      const created = await service.create({ name: "Acme Inc." });

      expect(created).toEqual({
        id: ID,
        name: "Acme Inc.",
        created_at: "2026-12-02T10:00:00.000Z",
        updated_at: "2026-12-02T10:00:00.000Z",
        api_key: expect.any(String),
        sandbox_api_key: expect.any(String),
      });
    });

    it("turns a duplicate name into a 409", async () => {
      tenantRepository.insert.mockRejectedValue(duplicateName());

      await expect(service.create({ name: "Acme Inc." })).rejects.toBeInstanceOf(ConflictException);
    });

    it("lets an unexpected error through unchanged", async () => {
      const boom = new Error("boom");
      tenantRepository.insert.mockRejectedValue(boom);

      await expect(service.create({ name: "Acme Inc." })).rejects.toBe(boom);
    });
  });

  describe("update", () => {
    it("returns the renamed tenant", async () => {
      tenantRepository.update.mockResolvedValue(row({ name: "New name" }));

      await expect(service.update(ID, { name: "New name" })).resolves.toMatchObject({
        id: ID,
        name: "New name",
      });
      expect(tenantRepository.update).toHaveBeenCalledWith(ID, { name: "New name" });
    });

    it("throws 404 for an unknown tenant", async () => {
      tenantRepository.update.mockResolvedValue(undefined);

      await expect(service.update(ID, { name: "x" })).rejects.toBeInstanceOf(NotFoundException);
    });

    it("turns a duplicate name into a 409", async () => {
      tenantRepository.update.mockRejectedValue(duplicateName());

      await expect(service.update(ID, { name: "x" })).rejects.toBeInstanceOf(ConflictException);
    });

    it("lets an unexpected error through unchanged", async () => {
      const boom = new Error("boom");
      tenantRepository.update.mockRejectedValue(boom);

      await expect(service.update(ID, { name: "x" })).rejects.toBe(boom);
    });
  });

  describe("rotateApiKeys", () => {
    beforeEach(() => tenantRepository.updateApiKeyHashes.mockResolvedValue(row()));

    it("replaces only the live key and stores only its hash", async () => {
      const result = await service.rotateApiKeys(ID, { keys: ["live"] });

      expect(Object.keys(result)).toEqual(["api_key"]);
      expect(result.api_key).toMatch(/^lb_[A-Za-z0-9_-]{43}$/);
      expect(tenantRepository.updateApiKeyHashes).toHaveBeenCalledWith(ID, {
        api_key_hash: hashApiKey(result.api_key ?? ""),
      });
    });

    it("replaces only the sandbox key", async () => {
      const result = await service.rotateApiKeys(ID, { keys: ["sandbox"] });

      expect(Object.keys(result)).toEqual(["sandbox_api_key"]);
      expect(result.sandbox_api_key).toMatch(/^lb_test_/);
      expect(tenantRepository.updateApiKeyHashes).toHaveBeenCalledWith(ID, {
        sandbox_api_key_hash: hashApiKey(result.sandbox_api_key ?? ""),
      });
    });

    it("replaces both in one update", async () => {
      const result = await service.rotateApiKeys(ID, { keys: ["live", "sandbox"] });

      expect(tenantRepository.updateApiKeyHashes).toHaveBeenCalledTimes(1);
      expect(tenantRepository.updateApiKeyHashes).toHaveBeenCalledWith(ID, {
        api_key_hash: hashApiKey(result.api_key ?? ""),
        sandbox_api_key_hash: hashApiKey(result.sandbox_api_key ?? ""),
      });
    });

    it("throws 404 for an unknown tenant", async () => {
      tenantRepository.updateApiKeyHashes.mockResolvedValue(undefined);

      await expect(service.rotateApiKeys(ID, { keys: ["live"] })).rejects.toBeInstanceOf(
        NotFoundException
      );
    });
  });

  describe("findOne", () => {
    it("returns the tenant", async () => {
      tenantRepository.findById.mockResolvedValue(row());

      await expect(service.findOne(ID)).resolves.toMatchObject({ id: ID, name: "Acme Inc." });
    });

    it("throws 404 for an unknown id", async () => {
      tenantRepository.findById.mockResolvedValue(undefined);

      await expect(service.findOne(ID)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("list", () => {
    it("asks for one extra row and sets next_cursor when another page exists", async () => {
      const rows = [row({ id: "a" }), row({ id: "b" }), row({ id: "c" })];
      tenantRepository.list.mockResolvedValue(rows);

      const page = await service.list({ limit: 2 });

      expect(tenantRepository.list).toHaveBeenCalledWith({ limit: 3 });
      expect(page.data.map((tenant) => tenant.id)).toEqual(["a", "b"]);
      expect(page.next_cursor).toBe("b");
    });

    it("has a null next_cursor on the last page", async () => {
      tenantRepository.list.mockResolvedValue([row({ id: "a" })]);

      await expect(service.list({ limit: 2 })).resolves.toMatchObject({ next_cursor: null });
    });
  });

  describe("flexprice key", () => {
    it("setFlexpriceKey throws NotFoundException for an unknown tenant", async () => {
      tenantRepository.setFlexpriceKey.mockResolvedValue(false);
      await expect(service.setFlexpriceKey(ID, "v1.x.y.z")).rejects.toBeInstanceOf(
        NotFoundException
      );
    });

    it("getFlexpriceKey returns undefined when none is set", async () => {
      tenantRepository.findFlexpriceKey.mockResolvedValue(undefined);
      await expect(service.getFlexpriceKey(ID)).resolves.toBeUndefined();
    });
  });
});
