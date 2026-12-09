import { DatabaseError } from "pg";

import {
  BadGatewayException,
  ConflictException,
  GatewayTimeoutException,
  NotFoundException,
} from "@nestjs/common";

import type { DatabaseService } from "@/database/database.service.js";
import type { Account } from "@/database/types/account.table.js";
import type { KillBillClient } from "@/modules/kill-bill/kill-bill.client.js";
import { KillBillError } from "@/modules/kill-bill/kill-bill.error.js";
import type { TenantService } from "@/modules/tenant/tenant.service.js";

import type { AccountRepository } from "./account.repository.js";
import { AccountService } from "./account.service.js";

const TENANT = "0197e0a8-0000-7000-8000-000000000001";
const ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e";
const KILL_BILL_ID = "366ea776-acfb-4623-9fd7-0efb0c6de0de";
const credentials = { apiKey: "lb_key", apiSecret: "secret" };

const row = (overrides: Partial<Account> = {}): Account => ({
  id: ID,
  tenant_id: TENANT,
  kill_bill_account_id: null,
  name: "Ada",
  email: "ada@example.com",
  currency: "USD",
  country: null,
  time_zone: null,
  closed_at: null,
  created_at: new Date("2026-12-04T10:00:00Z"),
  updated_at: new Date("2026-12-04T10:00:00Z"),
  ...overrides,
});

const duplicateEmail = () => {
  const error = new DatabaseError("duplicate key", 0, "error");
  error.code = "23505";
  error.constraint = "account_tenant_id_email_key";
  return error;
};

describe("AccountService", () => {
  const trx = { trx: true };
  const accountRepository = {
    insert: vi.fn(),
    update: vi.fn(),
    findByIdForUpdate: vi.fn(),
    findById: vi.fn(),
    list: vi.fn(),
  };
  const tenantService = { getKillBillCredentials: vi.fn() };
  const killBillClient = { create: vi.fn(), request: vi.fn() };
  const db = { withTransaction: vi.fn((fn: (trx: unknown) => Promise<unknown>) => fn(trx)) };
  const service = new AccountService(
    accountRepository as unknown as AccountRepository,
    tenantService as unknown as TenantService,
    killBillClient as unknown as KillBillClient,
    db as unknown as DatabaseService
  );

  beforeEach(() => {
    vi.resetAllMocks();
    db.withTransaction.mockImplementation((fn: (trx: unknown) => Promise<unknown>) => fn(trx));
    tenantService.getKillBillCredentials.mockResolvedValue(credentials);
    accountRepository.insert.mockResolvedValue(row());
    accountRepository.update.mockResolvedValue(row({ kill_bill_account_id: KILL_BILL_ID }));
    accountRepository.findByIdForUpdate.mockResolvedValue(
      row({ kill_bill_account_id: KILL_BILL_ID })
    );
    killBillClient.create.mockResolvedValue(KILL_BILL_ID);
    killBillClient.request.mockResolvedValue(undefined);
  });

  describe("create", () => {
    it("inserts in the transaction, then creates the account in Kill Bill as the tenant", async () => {
      await service.create(TENANT, { name: "Ada", email: "ada@example.com", currency: "USD" });

      expect(accountRepository.insert).toHaveBeenCalledWith(
        expect.objectContaining({ tenant_id: TENANT, email: "ada@example.com" }),
        trx
      );
      expect(killBillClient.create).toHaveBeenCalledWith("/accounts", {
        tenant: credentials,
        body: expect.objectContaining({ externalKey: ID, currency: "USD", name: "Ada" }),
      });
      expect(accountRepository.insert.mock.invocationCallOrder[0]).toBeLessThan(
        killBillClient.create.mock.invocationCallOrder[0] ?? 0
      );
      expect(accountRepository.update).toHaveBeenCalledWith(
        TENANT,
        ID,
        { kill_bill_account_id: KILL_BILL_ID },
        trx
      );
    });

    it("returns the account without Kill Bill's id", async () => {
      const created = await service.create(TENANT, {
        name: "Ada",
        email: "ada@example.com",
        currency: "USD",
      });
      expect(created).not.toHaveProperty("kill_bill_account_id");
      expect(created).toMatchObject({ id: ID, tenant_id: TENANT, closed_at: null });
    });

    it("404s for an unknown tenant without touching the database", async () => {
      tenantService.getKillBillCredentials.mockRejectedValue(new NotFoundException());
      await expect(
        service.create(TENANT, { name: "Ada", email: "a@b.co", currency: "USD" })
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(accountRepository.insert).not.toHaveBeenCalled();
    });

    it("turns a duplicate email into a 409 and never calls Kill Bill", async () => {
      accountRepository.insert.mockRejectedValue(duplicateEmail());
      await expect(
        service.create(TENANT, { name: "Ada", email: "a@b.co", currency: "USD" })
      ).rejects.toBeInstanceOf(ConflictException);
      expect(killBillClient.create).not.toHaveBeenCalled();
    });

    it("turns a Kill Bill rejection into a 502 without leaking its message", async () => {
      killBillClient.create.mockRejectedValue(new KillBillError(500, "internals"));
      const error = await service
        .create(TENANT, { name: "Ada", email: "a@b.co", currency: "USD" })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadGatewayException);
      expect(String((error as Error).message)).not.toContain("internals");
    });

    it("turns a timeout into a 504", async () => {
      killBillClient.create.mockRejectedValue(
        Object.assign(new Error("t"), { name: "TimeoutError" })
      );
      await expect(
        service.create(TENANT, { name: "Ada", email: "a@b.co", currency: "USD" })
      ).rejects.toBeInstanceOf(GatewayTimeoutException);
    });
  });

  describe("findOne", () => {
    it("returns the account of the tenant", async () => {
      accountRepository.findById.mockResolvedValue(row());
      await expect(service.findOne(TENANT, ID)).resolves.toMatchObject({ id: ID });
      expect(accountRepository.findById).toHaveBeenCalledWith(TENANT, ID);
    });

    it("404s when it isn't found in the tenant", async () => {
      accountRepository.findById.mockResolvedValue(undefined);
      await expect(service.findOne(TENANT, ID)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("list", () => {
    it("asks for one extra row and sets next_cursor when another page exists", async () => {
      accountRepository.list.mockResolvedValue([
        row({ id: "a" }),
        row({ id: "b" }),
        row({ id: "c" }),
      ]);
      const page = await service.list({ tenantId: TENANT, limit: 2 });
      expect(accountRepository.list).toHaveBeenCalledWith({ tenantId: TENANT, limit: 3 });
      expect(page.data.map((a) => a.id)).toEqual(["a", "b"]);
      expect(page.next_cursor).toBe("b");
    });

    it("has a null next_cursor on the last page", async () => {
      accountRepository.list.mockResolvedValue([row({ id: "a" })]);
      await expect(service.list({ tenantId: TENANT, limit: 2 })).resolves.toMatchObject({
        next_cursor: null,
      });
    });
  });

  describe("update", () => {
    it("updates the row, then Kill Bill, in one transaction", async () => {
      accountRepository.update.mockResolvedValue(row({ name: "New" }));
      const updated = await service.update(TENANT, ID, { name: "New", time_zone: "UTC" });

      expect(accountRepository.update).toHaveBeenCalledWith(
        TENANT,
        ID,
        { name: "New", time_zone: "UTC" },
        trx
      );
      expect(killBillClient.request).toHaveBeenCalledWith("PUT", `/accounts/${KILL_BILL_ID}`, {
        tenant: credentials,
        body: { name: "New", email: undefined, country: undefined, timeZone: "UTC" },
      });
      expect(updated.name).toBe("New");
    });

    it("404s for an unknown account", async () => {
      accountRepository.findByIdForUpdate.mockResolvedValue(undefined);
      await expect(service.update(TENANT, ID, { name: "x" })).rejects.toBeInstanceOf(
        NotFoundException
      );
      expect(killBillClient.request).not.toHaveBeenCalled();
    });

    it("409s for a closed account", async () => {
      accountRepository.findByIdForUpdate.mockResolvedValue(row({ closed_at: new Date() }));
      await expect(service.update(TENANT, ID, { name: "x" })).rejects.toBeInstanceOf(
        ConflictException
      );
      expect(killBillClient.request).not.toHaveBeenCalled();
    });

    it("turns a duplicate email into a 409", async () => {
      accountRepository.update.mockRejectedValue(duplicateEmail());
      await expect(service.update(TENANT, ID, { email: "a@b.co" })).rejects.toBeInstanceOf(
        ConflictException
      );
    });

    it("turns a Kill Bill rejection into a 502", async () => {
      killBillClient.request.mockRejectedValue(new KillBillError(400, "bad"));
      await expect(service.update(TENANT, ID, { name: "x" })).rejects.toBeInstanceOf(
        BadGatewayException
      );
    });
  });

  describe("close", () => {
    it("marks the row closed, then closes the account in Kill Bill", async () => {
      await service.close(TENANT, ID);
      expect(accountRepository.update).toHaveBeenCalledWith(
        TENANT,
        ID,
        { closed_at: expect.any(Date) },
        trx
      );
      expect(killBillClient.request).toHaveBeenCalledWith("DELETE", `/accounts/${KILL_BILL_ID}`, {
        tenant: credentials,
      });
    });

    it("does nothing for an account that is already closed", async () => {
      accountRepository.findByIdForUpdate.mockResolvedValue(row({ closed_at: new Date() }));
      await service.close(TENANT, ID);
      expect(killBillClient.request).not.toHaveBeenCalled();
    });

    it("404s for an unknown account", async () => {
      accountRepository.findByIdForUpdate.mockResolvedValue(undefined);
      await expect(service.close(TENANT, ID)).rejects.toBeInstanceOf(NotFoundException);
    });

    it("turns a Kill Bill rejection into a 502 so the row stays open", async () => {
      killBillClient.request.mockRejectedValue(new KillBillError(500, "x"));
      await expect(service.close(TENANT, ID)).rejects.toBeInstanceOf(BadGatewayException);
    });
  });
});
