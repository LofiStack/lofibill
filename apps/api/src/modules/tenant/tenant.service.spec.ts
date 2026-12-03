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
import type { KauiClient } from "@/modules/kaui/kaui.client.js";
import { KauiError } from "@/modules/kaui/kaui.error.js";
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
  const repo = {
    insert: vi.fn(),
    setKillBillTenantId: vi.fn(),
    findById: vi.fn(),
    list: vi.fn(),
  };
  const killBill = { create: vi.fn() };
  const kaui = { enabled: true, addTenant: vi.fn() };
  const cipher = { encrypt: vi.fn((plain: string) => `encrypted(${plain})`) };
  const db = {
    withTransaction: vi.fn((fn: (trx: unknown) => Promise<unknown>) => fn(trx)),
  };
  const service = new TenantService(
    repo as unknown as TenantRepository,
    killBill as unknown as KillBillClient,
    cipher as unknown as SecretCipher,
    db as unknown as DatabaseService,
    kaui as unknown as KauiClient
  );

  beforeEach(() => {
    vi.clearAllMocks();
    repo.insert.mockResolvedValue(row());
    repo.setKillBillTenantId.mockResolvedValue(row({ kill_bill_tenant_id: KILL_BILL_ID }));
    killBill.create.mockResolvedValue(KILL_BILL_ID);
    kaui.enabled = true;
    kaui.addTenant.mockResolvedValue(undefined);
  });

  describe("create", () => {
    it("inserts the row in the transaction, then creates the tenant in Kill Bill with our id as external key", async () => {
      await service.create({ name: "Acme Inc." });

      const [inserted, executor] = repo.insert.mock.calls[0] ?? [];
      expect(executor).toBe(trx);
      expect(inserted).toMatchObject({
        name: "Acme Inc.",
        api_key: expect.stringMatching(/^lb_[0-9a-f]{32}$/),
      });

      const [path, options] = killBill.create.mock.calls[0] ?? [];
      expect(path).toBe("/tenants");
      expect(options.body).toEqual({
        apiKey: inserted.api_key,
        apiSecret: expect.any(String),
        externalKey: ID,
      });
      // The row is written before Kill Bill is called, which can't undo a tenant.
      expect(repo.insert.mock.invocationCallOrder[0]).toBeLessThan(
        killBill.create.mock.invocationCallOrder[0] ?? 0
      );
    });

    it("saves the id Kill Bill generated, in the same transaction", async () => {
      await service.create({ name: "Acme Inc." });

      expect(repo.setKillBillTenantId).toHaveBeenCalledWith(ID, KILL_BILL_ID, trx);
      expect(killBill.create.mock.invocationCallOrder[0]).toBeLessThan(
        repo.setKillBillTenantId.mock.invocationCallOrder[0] ?? 0
      );
    });

    it("fails the create, so the transaction rolls back, when the id can't be saved", async () => {
      const boom = new Error("boom");
      repo.setKillBillTenantId.mockRejectedValue(boom);

      await expect(service.create({ name: "Acme Inc." })).rejects.toBe(boom);
    });

    it("stores the secret encrypted, never in plain text", async () => {
      await service.create({ name: "Acme Inc." });

      const apiSecret = killBill.create.mock.calls[0]?.[1].body.apiSecret;
      expect(repo.insert.mock.calls[0]?.[0].api_secret).toBe(`encrypted(${apiSecret})`);
      expect(JSON.stringify(repo.insert.mock.calls[0]?.[0])).not.toContain(`"${apiSecret}"`);
    });

    it("generates fresh credentials for every tenant", async () => {
      await service.create({ name: "A" });
      await service.create({ name: "B" });

      const [first, second] = killBill.create.mock.calls.map((call) => call[1].body);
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

    describe("Kaui", () => {
      it("registers the tenant with its name and plain-text credentials once the transaction commits", async () => {
        await service.create({ name: "Acme Inc." });

        const [, options] = killBill.create.mock.calls[0] ?? [];
        const { apiKey, apiSecret } = options.body;
        expect(kaui.addTenant).toHaveBeenCalledWith({ name: "Acme Inc.", apiKey, apiSecret });
        // After the commit: a rolled-back create must not leave a tenant behind in Kaui.
        const committed = db.withTransaction.mock.results[0]?.value as Promise<unknown>;
        await committed;
        expect(kaui.addTenant.mock.invocationCallOrder[0]).toBeGreaterThan(
          repo.setKillBillTenantId.mock.invocationCallOrder[0] ?? 0
        );
      });

      it("skips Kaui when it isn't configured", async () => {
        kaui.enabled = false;

        await service.create({ name: "Acme Inc." });

        expect(kaui.addTenant).not.toHaveBeenCalled();
      });

      it("doesn't register anything when Kill Bill failed", async () => {
        killBill.create.mockRejectedValue(new KillBillError(500, "boom"));

        await expect(service.create({ name: "Acme Inc." })).rejects.toBeInstanceOf(
          BadGatewayException
        );
        expect(kaui.addTenant).not.toHaveBeenCalled();
      });

      it("still returns the tenant when Kaui fails: the tenant exists in Kill Bill and can't be undone", async () => {
        kaui.addTenant.mockRejectedValue(new KauiError("Kaui rejected the login"));

        await expect(service.create({ name: "Acme Inc." })).resolves.toMatchObject({ id: ID });
      });
    });

    it("turns a duplicate name into a 409 and never calls Kill Bill", async () => {
      repo.insert.mockRejectedValue(duplicateName());

      await expect(service.create({ name: "Acme Inc." })).rejects.toBeInstanceOf(ConflictException);
      expect(killBill.create).not.toHaveBeenCalled();
    });

    it("turns a Kill Bill rejection into a 502 without leaking its message", async () => {
      killBill.create.mockRejectedValue(new KillBillError(500, "stack trace with internals"));

      const error = await service.create({ name: "Acme Inc." }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadGatewayException);
      expect(String((error as Error).message)).not.toContain("internals");
    });

    it("turns a timeout into a 504 and an unreachable Kill Bill into a 502", async () => {
      killBill.create.mockRejectedValueOnce(
        Object.assign(new Error("timed out"), { name: "TimeoutError" })
      );
      await expect(service.create({ name: "A" })).rejects.toBeInstanceOf(GatewayTimeoutException);

      killBill.create.mockRejectedValueOnce(new TypeError("fetch failed"));
      await expect(service.create({ name: "B" })).rejects.toBeInstanceOf(BadGatewayException);
    });

    it("lets an unexpected error through unchanged", async () => {
      const boom = new Error("boom");
      repo.insert.mockRejectedValue(boom);

      await expect(service.create({ name: "Acme Inc." })).rejects.toBe(boom);
    });
  });

  describe("findOne", () => {
    it("returns the tenant", async () => {
      repo.findById.mockResolvedValue(row());

      await expect(service.findOne(ID)).resolves.toMatchObject({ id: ID, name: "Acme Inc." });
    });

    it("throws 404 for an unknown id", async () => {
      repo.findById.mockResolvedValue(undefined);

      await expect(service.findOne(ID)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("list", () => {
    it("asks for one extra row and sets next_cursor when another page exists", async () => {
      const rows = [row({ id: "a" }), row({ id: "b" }), row({ id: "c" })];
      repo.list.mockResolvedValue(rows);

      const page = await service.list({ limit: 2 });

      expect(repo.list).toHaveBeenCalledWith({ limit: 3 });
      expect(page.data.map((tenant) => tenant.id)).toEqual(["a", "b"]);
      expect(page.next_cursor).toBe("b");
    });

    it("has a null next_cursor on the last page", async () => {
      repo.list.mockResolvedValue([row({ id: "a" })]);

      await expect(service.list({ limit: 2 })).resolves.toMatchObject({ next_cursor: null });
    });
  });
});
