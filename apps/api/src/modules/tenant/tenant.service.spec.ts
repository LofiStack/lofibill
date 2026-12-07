import { DatabaseError } from "pg";

import {
  BadGatewayException,
  ConflictException,
  GatewayTimeoutException,
  NotFoundException,
} from "@nestjs/common";

import type { SecretCipher } from "@/crypto/secret-cipher.js";
import type { DatabaseService } from "@/database/database.service.js";
import type { TenantPublic } from "@/database/types/tenant.table.js";
import type { KillBillClient } from "@/modules/kill-bill/kill-bill.client.js";
import { KillBillError } from "@/modules/kill-bill/kill-bill.error.js";

import { TenantRepository } from "./tenant.repository.js";
import { TenantService } from "./tenant.service.js";

const ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e";
const KILL_BILL_ID = "366ea776-acfb-4623-9fd7-0efb0c6de0de";
const row = (overrides: Partial<TenantPublic> = {}): TenantPublic => ({
  id: ID,
  name: "Acme Inc.",
  kill_bill_tenant_id: null,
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
  const trx = { trx: true };
  const tenantRepository = {
    insert: vi.fn(),
    setKillBillTenantId: vi.fn(),
    findById: vi.fn(),
    list: vi.fn(),
  };
  const killBillClient = { create: vi.fn() };
  const secretCipher = { encrypt: vi.fn((plain: string) => `encrypted(${plain})`) };
  const db = {
    withTransaction: vi.fn((fn: (trx: unknown) => Promise<unknown>) => fn(trx)),
  };
  const service = new TenantService(
    tenantRepository as unknown as TenantRepository,
    killBillClient as unknown as KillBillClient,
    secretCipher as unknown as SecretCipher,
    db as unknown as DatabaseService
  );

  beforeEach(() => {
    vi.clearAllMocks();
    tenantRepository.insert.mockResolvedValue(row());
    tenantRepository.setKillBillTenantId.mockResolvedValue(
      row({ kill_bill_tenant_id: KILL_BILL_ID })
    );
    killBillClient.create.mockResolvedValue(KILL_BILL_ID);
  });

  describe("create", () => {
    it("inserts the row in the transaction, then creates the tenant in Kill Bill with our id as external key", async () => {
      await service.create({ name: "Acme Inc." });

      const [inserted, executor] = tenantRepository.insert.mock.calls[0] ?? [];
      expect(executor).toBe(trx);
      expect(inserted).toMatchObject({
        name: "Acme Inc.",
        api_key: expect.stringMatching(/^lb_[0-9a-f]{32}$/),
      });

      const [path, options] = killBillClient.create.mock.calls[0] ?? [];
      expect(path).toBe("/tenants");
      expect(options.body).toEqual({
        apiKey: inserted.api_key,
        apiSecret: expect.any(String),
        externalKey: ID,
      });
      // The row is written before Kill Bill is called, which can't undo a tenant.
      expect(tenantRepository.insert.mock.invocationCallOrder[0]).toBeLessThan(
        killBillClient.create.mock.invocationCallOrder[0] ?? 0
      );
    });

    it("saves the id Kill Bill generated, in the same transaction", async () => {
      await service.create({ name: "Acme Inc." });

      expect(tenantRepository.setKillBillTenantId).toHaveBeenCalledWith(ID, KILL_BILL_ID, trx);
      expect(killBillClient.create.mock.invocationCallOrder[0]).toBeLessThan(
        tenantRepository.setKillBillTenantId.mock.invocationCallOrder[0] ?? 0
      );
    });

    it("fails the create, so the transaction rolls back, when the id can't be saved", async () => {
      const boom = new Error("boom");
      tenantRepository.setKillBillTenantId.mockRejectedValue(boom);

      await expect(service.create({ name: "Acme Inc." })).rejects.toBe(boom);
    });

    it("stores the secret encrypted, never in plain text", async () => {
      await service.create({ name: "Acme Inc." });

      const apiSecret = killBillClient.create.mock.calls[0]?.[1].body.apiSecret;
      expect(tenantRepository.insert.mock.calls[0]?.[0].api_secret).toBe(`encrypted(${apiSecret})`);
      expect(JSON.stringify(tenantRepository.insert.mock.calls[0]?.[0])).not.toContain(
        `"${apiSecret}"`
      );
    });

    it("generates fresh credentials for every tenant", async () => {
      await service.create({ name: "A" });
      await service.create({ name: "B" });

      const [first, second] = killBillClient.create.mock.calls.map((call) => call[1].body);
      expect(first.apiKey).not.toBe(second.apiKey);
      expect(first.apiSecret).not.toBe(second.apiSecret);
    });

    it("returns the tenant without its credentials or Kill Bill's id", async () => {
      const created = await service.create({ name: "Acme Inc." });

      expect(created).toEqual({
        id: ID,
        name: "Acme Inc.",
        created_at: "2026-12-02T10:00:00.000Z",
        updated_at: "2026-12-02T10:00:00.000Z",
      });
    });

    it("turns a duplicate name into a 409 and never calls Kill Bill", async () => {
      tenantRepository.insert.mockRejectedValue(duplicateName());

      await expect(service.create({ name: "Acme Inc." })).rejects.toBeInstanceOf(ConflictException);
      expect(killBillClient.create).not.toHaveBeenCalled();
    });

    it("turns a Kill Bill rejection into a 502 without leaking its message", async () => {
      killBillClient.create.mockRejectedValue(new KillBillError(500, "stack trace with internals"));

      const error = await service.create({ name: "Acme Inc." }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadGatewayException);
      expect(String((error as Error).message)).not.toContain("internals");
    });

    it("turns a timeout into a 504 and an unreachable Kill Bill into a 502", async () => {
      killBillClient.create.mockRejectedValueOnce(
        Object.assign(new Error("timed out"), { name: "TimeoutError" })
      );
      await expect(service.create({ name: "A" })).rejects.toBeInstanceOf(GatewayTimeoutException);

      killBillClient.create.mockRejectedValueOnce(new TypeError("fetch failed"));
      await expect(service.create({ name: "B" })).rejects.toBeInstanceOf(BadGatewayException);
    });

    it("lets an unexpected error through unchanged", async () => {
      const boom = new Error("boom");
      tenantRepository.insert.mockRejectedValue(boom);

      await expect(service.create({ name: "Acme Inc." })).rejects.toBe(boom);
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
});
