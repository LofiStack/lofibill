import {
  BadGatewayException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";

import { decryptSecret } from "@/crypto/secret-box.js";
import type { FlexpriceSync } from "@/database/types/flexprice-sync.table.js";
import type { FlexpriceSyncRepository } from "@/modules/flexprice-sync/flexprice-sync.repository.js";
import type { FlexpriceSyncService } from "@/modules/flexprice-sync/flexprice-sync.service.js";
import type { TenantService } from "@/modules/tenant/tenant.service.js";

import type { FlexpriceClient } from "./flexprice.client.js";
import {
  FlexpriceAuthError,
  FlexpriceRejectedError,
  FlexpriceTransientError,
  KeyLockBusyError,
} from "./flexprice.errors.js";
import { FlexpriceService } from "./flexprice.service.js";
import { derivePassword } from "./provisioning.js";

const TENANT = "0197e0a8-0000-7000-8000-000000000001";
const ROW = "0197e0a8-0000-7000-8000-0000000000aa";
const KEY_B64 = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const PLAIN = "fp_live_super_secret";
const NOW = new Date("2026-12-07T10:00:00Z");

const row = (overrides: Partial<FlexpriceSync> = {}): FlexpriceSync => ({
  id: ROW,
  tenant_id: TENANT,
  entity_type: "plan",
  entity_id: "0197e0a8-0000-7000-8000-0000000000bb",
  flexprice_id: null,
  status: "failed",
  version: 3,
  synced_version: 0,
  attempts: 5,
  last_error: "boom",
  next_attempt_at: NOW,
  locked_until: null,
  meta: {},
  synced_at: null,
  created_at: NOW,
  updated_at: NOW,
  ...overrides,
});

describe("FlexpriceService", () => {
  const tenantService = {
    setFlexpriceKey: vi.fn(),
    setFlexpriceKeyIfAbsent: vi.fn(),
    getFlexpriceKey: vi.fn(),
    findOne: vi.fn(),
  };
  const repository = {
    backfillTenant: vi.fn(),
    retryAllFailed: vi.fn(),
    makePendingDue: vi.fn(),
    retry: vi.fn(),
    retryParentFailedChildren: vi.fn(),
    findById: vi.fn(),
    listByTenant: vi.fn(),
    countByStatus: vi.fn(),
    findByEntity: vi.fn(),
    clearKeyProvenance: vi.fn(),
    withLock: vi.fn(),
  };
  const syncService = { dispatch: vi.fn(), markDirty: vi.fn() };
  const client = {
    login: vi.fn(),
    listEnvironments: vi.fn(),
    createApiKey: vi.fn(),
    listApiKeys: vi.fn(),
    deleteApiKey: vi.fn(),
  };
  const build = (encryptionKey: string | undefined) =>
    new FlexpriceService(
      tenantService as unknown as TenantService,
      repository as unknown as FlexpriceSyncRepository,
      syncService as unknown as FlexpriceSyncService,
      client as unknown as FlexpriceClient,
      {
        get: (name: string) =>
          name === "FLEXPRICE_PROVISION_EMAIL_DOMAIN" ? "tenants.test" : encryptionKey,
      } as unknown as ConfigService<never, true>
    );

  beforeEach(() => {
    vi.resetAllMocks();
    tenantService.findOne.mockResolvedValue({ id: TENANT });
    repository.withLock.mockImplementation(async (_key: string, fn: () => unknown) => ({
      busy: false,
      value: await fn(),
    }));
  });

  it("connect encrypts the key, stores ciphertext and backfills", async () => {
    repository.backfillTenant.mockResolvedValue(7);
    repository.retryAllFailed.mockResolvedValue(0);
    await expect(build(KEY_B64).connect(TENANT, PLAIN)).resolves.toEqual({ queued: 7 });
    const [id, stored] = tenantService.setFlexpriceKey.mock.calls[0] as [string, string];
    expect(id).toBe(TENANT);
    expect(decryptSecret(stored, Buffer.from(KEY_B64, "base64"))).toBe(PLAIN);
    expect(repository.backfillTenant).toHaveBeenCalledWith(TENANT);
  });

  it("saveKey stores ciphertext and requeues the tenant's rows without a tenant lookup", async () => {
    repository.backfillTenant.mockResolvedValue(1);
    repository.retryAllFailed.mockResolvedValue(2);
    await expect(build(KEY_B64).saveKey(TENANT, PLAIN)).resolves.toEqual({
      queued: 3,
      saved: true,
    });
    expect(tenantService.findOne).not.toHaveBeenCalled();
    const [, stored] = tenantService.setFlexpriceKey.mock.calls[0] as [string, string];
    expect(stored).not.toContain(PLAIN);
    expect(repository.makePendingDue).toHaveBeenCalledWith(TENANT);
  });

  it("provision marks the tenant row dirty, dispatches it and returns the status", async () => {
    tenantService.getFlexpriceKey.mockResolvedValue(undefined);
    syncService.markDirty.mockResolvedValue(row({ entity_type: "tenant", entity_id: TENANT }));
    repository.countByStatus.mockResolvedValue({ pending: 1, synced: 0, failed: 0 });
    await expect(build(KEY_B64).provision(TENANT)).resolves.toEqual({
      connected: false,
      counts: { pending: 1, synced: 0, failed: 0 },
    });
    expect(syncService.markDirty).toHaveBeenCalledWith(TENANT, "tenant", TENANT);
    expect(syncService.dispatch).toHaveBeenCalled();
  });

  it("provision refuses a tenant that already has a key", async () => {
    tenantService.getFlexpriceKey.mockResolvedValue("v1.cipher");
    await expect(build(KEY_B64).provision(TENANT)).rejects.toBeInstanceOf(ConflictException);
    expect(syncService.markDirty).not.toHaveBeenCalled();
  });

  describe("rotateKey", () => {
    beforeEach(() => {
      client.login.mockResolvedValue({ token: "jwt", tenantId: "fp_ten" });
      client.listEnvironments.mockResolvedValue([
        { id: "env_dev", name: "S", type: "development" },
      ]);
      client.createApiKey.mockResolvedValue("sk_new");
      repository.backfillTenant.mockResolvedValue(0);
      repository.retryAllFailed.mockResolvedValue(0);
      tenantService.setFlexpriceKey.mockResolvedValue(undefined);
      repository.findByEntity.mockResolvedValue(
        row({
          entity_type: "tenant",
          entity_id: TENANT,
          status: "synced",
          flexprice_id: "fp_ten",
          meta: { environment_id: "env_dev" },
        })
      );
    });

    it("refuses a tenant whose stored key lofibill did not create (no provenance on its row)", async () => {
      repository.findByEntity.mockResolvedValue(row({ entity_type: "tenant", meta: {} }));
      await expect(build(KEY_B64).rotateKey(TENANT)).rejects.toBeInstanceOf(ConflictException);
      expect(client.login).not.toHaveBeenCalled();
    });

    it("refuses when the provisioned login belongs to a different Flexprice tenant than the one synced", async () => {
      client.login.mockResolvedValue({ token: "jwt", tenantId: "fp_other" });
      await expect(build(KEY_B64).rotateKey(TENANT)).rejects.toBeInstanceOf(ConflictException);
      expect(client.createApiKey).not.toHaveBeenCalled();
    });

    it("answers 409 when another key operation holds the tenant's lock", async () => {
      repository.withLock.mockResolvedValue({ busy: true });
      await expect(build(KEY_B64).rotateKey(TENANT)).rejects.toBeInstanceOf(ConflictException);
      expect(client.login).not.toHaveBeenCalled();
    });

    it("says the new key is saved when only revoking the old keys failed", async () => {
      client.listApiKeys.mockRejectedValue(new FlexpriceTransientError("down"));
      const error = await build(KEY_B64)
        .rotateKey(TENANT)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect((error as Error).message).toContain("new key is saved");
      expect(tenantService.setFlexpriceKey).toHaveBeenCalled();
    });

    it("answers 502, not 500, when Flexprice rejects a rotation call", async () => {
      client.createApiKey.mockRejectedValue(new FlexpriceRejectedError("nope", 400));
      await expect(build(KEY_B64).rotateKey(TENANT)).rejects.toBeInstanceOf(BadGatewayException);
    });

    it("saves the new key first, then deletes the older lofibill keys and nothing else", async () => {
      client.listApiKeys.mockImplementation(async () => [
        { id: "k_old", name: "lofibill-0" },
        { id: "k_new", name: client.createApiKey.mock.calls[0]?.[2] },
        { id: "k_other", name: "someone-elses" },
      ]);
      await build(KEY_B64).rotateKey(TENANT);
      expect(client.login).toHaveBeenCalledWith({
        email: `tenant-${TENANT}@tenants.test`,
        password: derivePassword(Buffer.from(KEY_B64, "base64"), TENANT),
      });
      expect(client.createApiKey).toHaveBeenCalledWith(
        "jwt",
        "env_dev",
        expect.stringMatching(/^lofibill-rotated-/)
      );
      expect(client.deleteApiKey).toHaveBeenCalledTimes(1);
      expect(client.deleteApiKey).toHaveBeenCalledWith("jwt", "env_dev", "k_old");
      expect(tenantService.setFlexpriceKey.mock.invocationCallOrder[0]).toBeLessThan(
        client.deleteApiKey.mock.invocationCallOrder[0] ?? 0
      );
    });

    it("answers 409 when the tenant was not provisioned by lofibill (login is refused)", async () => {
      client.login.mockRejectedValue(new FlexpriceAuthError("bad credentials"));
      await expect(build(KEY_B64).rotateKey(TENANT)).rejects.toBeInstanceOf(ConflictException);
      expect(client.createApiKey).not.toHaveBeenCalled();
    });

    it("answers 503 and keeps the old key when Flexprice is down", async () => {
      client.login.mockRejectedValue(new FlexpriceTransientError("down"));
      await expect(build(KEY_B64).rotateKey(TENANT)).rejects.toBeInstanceOf(
        ServiceUnavailableException
      );
      expect(tenantService.setFlexpriceKey).not.toHaveBeenCalled();
    });
  });

  it("saveKey with ifAbsent stores nothing and requeues nothing when a key is already there", async () => {
    tenantService.setFlexpriceKeyIfAbsent.mockResolvedValue(false);
    await expect(build(KEY_B64).saveKey(TENANT, PLAIN, { ifAbsent: true })).resolves.toEqual({
      queued: 0,
      saved: false,
    });
    expect(tenantService.setFlexpriceKey).not.toHaveBeenCalled();
    expect(repository.backfillTenant).not.toHaveBeenCalled();
  });

  it("connect drops the claim that the stored key came from a lofibill-provisioned tenant", async () => {
    repository.backfillTenant.mockResolvedValue(0);
    repository.retryAllFailed.mockResolvedValue(0);
    await build(KEY_B64).connect(TENANT, PLAIN);
    expect(repository.clearKeyProvenance).toHaveBeenCalledWith(TENANT);
  });

  it("connect also requeues failed rows and counts them in queued", async () => {
    repository.backfillTenant.mockResolvedValue(2);
    repository.retryAllFailed.mockResolvedValue(3);
    await expect(build(KEY_B64).connect(TENANT, PLAIN)).resolves.toEqual({ queued: 5 });
    expect(repository.retryAllFailed).toHaveBeenCalledWith(TENANT);
  });

  it("connect makes the tenant's pending rows due now, so rows put off for want of a key go next", async () => {
    repository.backfillTenant.mockResolvedValue(0);
    repository.retryAllFailed.mockResolvedValue(0);
    await build(KEY_B64).connect(TENANT, PLAIN);
    expect(repository.makePendingDue).toHaveBeenCalledWith(TENANT);
  });

  it("an unknown tenant is a 404 even when no encryption key is configured", async () => {
    tenantService.findOne.mockRejectedValue(new NotFoundException("Tenant not found"));
    await expect(build(undefined).connect(TENANT, PLAIN)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("the stored value is never the plain key", async () => {
    repository.backfillTenant.mockResolvedValue(0);
    repository.retryAllFailed.mockResolvedValue(0);
    await build(KEY_B64).connect(TENANT, PLAIN);
    const stored = tenantService.setFlexpriceKey.mock.calls[0]?.[1] as string;
    expect(stored).not.toContain(PLAIN);
  });

  it("connect returns 404 for an unknown tenant and backfills nothing", async () => {
    tenantService.setFlexpriceKey.mockRejectedValue(new NotFoundException("Tenant not found"));
    await expect(build(KEY_B64).connect(TENANT, PLAIN)).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.backfillTenant).not.toHaveBeenCalled();
  });

  it("connect fails with 503, without the key, when no encryption key is configured", async () => {
    const error = await build(undefined)
      .connect(TENANT, PLAIN)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(JSON.stringify((error as Error).message)).not.toContain(PLAIN);
    expect(tenantService.setFlexpriceKey).not.toHaveBeenCalled();
  });

  it("status reports whether a key is stored, with the counts", async () => {
    tenantService.getFlexpriceKey.mockResolvedValue("v1.x.y.z");
    repository.countByStatus.mockResolvedValue({ pending: 1, synced: 2, failed: 3 });
    await expect(build(KEY_B64).status(TENANT)).resolves.toEqual({
      connected: true,
      counts: { pending: 1, synced: 2, failed: 3 },
    });
    tenantService.getFlexpriceKey.mockResolvedValue(undefined);
    expect((await build(KEY_B64).status(TENANT)).connected).toBe(false);
  });

  it("list returns a page with a cursor when more rows exist", async () => {
    repository.listByTenant.mockResolvedValue([
      row(),
      row({ id: "0197e0a8-0000-7000-8000-0000000000ab" }),
    ]);
    const page = await build(KEY_B64).list(TENANT, { limit: 1, status: "failed" });
    expect(repository.listByTenant).toHaveBeenCalledWith(TENANT, {
      status: "failed",
      afterId: undefined,
      limit: 2,
    });
    expect(page.data).toHaveLength(1);
    expect(page.next_cursor).toBe(ROW);
  });

  it("retry returns 404 for a synced row", async () => {
    repository.retry.mockResolvedValue(false);
    await expect(build(KEY_B64).retry(TENANT, ROW)).rejects.toBeInstanceOf(NotFoundException);
    expect(syncService.dispatch).not.toHaveBeenCalled();
  });

  it("retry dispatches the row at its current version", async () => {
    repository.retry.mockResolvedValue(true);
    repository.findById.mockResolvedValue(row({ status: "pending" }));
    await build(KEY_B64).retry(TENANT, ROW);
    expect(syncService.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ id: ROW, version: 3 })
    );
  });

  it.each(["feature", "plan", "account"] as const)(
    "retrying a %s also requeues the tenant's rows that failed waiting on a parent",
    async (entity_type) => {
      repository.retry.mockResolvedValue(true);
      repository.findById.mockResolvedValue(row({ status: "pending", entity_type }));
      await build(KEY_B64).retry(TENANT, ROW);
      expect(repository.retryParentFailedChildren).toHaveBeenCalledWith(TENANT);
    }
  );

  it("retrying a subscription requeues nothing else: nothing waits on one", async () => {
    repository.retry.mockResolvedValue(true);
    repository.findById.mockResolvedValue(row({ status: "pending", entity_type: "subscription" }));
    await build(KEY_B64).retry(TENANT, ROW);
    expect(repository.retryParentFailedChildren).not.toHaveBeenCalled();
  });
});
