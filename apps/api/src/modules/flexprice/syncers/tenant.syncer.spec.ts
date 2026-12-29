import type { ConfigService } from "@nestjs/config";

import type { FlexpriceSync } from "@/database/types/flexprice-sync.table.js";
import type { TenantService } from "@/modules/tenant/tenant.service.js";

import type { FlexpriceClient } from "../flexprice.client.js";
import {
  FlexpriceConflictError,
  FlexpriceRejectedError,
  FlexpriceTransientError,
  KeyLockBusyError,
} from "../flexprice.errors.js";
import type { FlexpriceService } from "../flexprice.service.js";
import { derivePassword } from "../provisioning.js";
import type { SyncContext } from "../syncer.js";
import { TenantSyncer } from "./tenant.syncer.js";

const TENANT = "0197e0a8-0000-7000-8000-000000000001";
const KEY = Buffer.alloc(32, 7);
const EMAIL = `tenant-${TENANT}@tenants.test`;

describe("TenantSyncer", () => {
  const tenantService = { getFlexpriceKey: vi.fn(), findOne: vi.fn() };
  const flexpriceService = { saveKey: vi.fn(), withKeyLock: vi.fn() };
  const client = {
    signup: vi.fn(),
    login: vi.fn(),
    listEnvironments: vi.fn(),
    createApiKey: vi.fn(),
  };
  const config = {
    get: (name: string) =>
      name === "FLEXPRICE_KEY_ENCRYPTION_KEY" ? KEY.toString("base64") : "tenants.test",
  } as unknown as ConfigService<never, true>;
  const syncer = new TenantSyncer(
    tenantService as unknown as TenantService,
    flexpriceService as unknown as FlexpriceService,
    config
  );
  const ctx = (attempts = 0, row: Partial<FlexpriceSync> = {}): SyncContext => ({
    row: {
      tenant_id: TENANT,
      entity_type: "tenant",
      entity_id: TENANT,
      attempts,
      flexprice_id: null,
      meta: {},
      ...row,
    } as FlexpriceSync,
    apiKey: "",
    client: client as unknown as FlexpriceClient,
    flexpriceIdOf: vi.fn(),
    syncRowOf: vi.fn(),
    checkpoint: vi.fn(),
  });

  beforeEach(() => {
    vi.resetAllMocks();
    tenantService.getFlexpriceKey.mockResolvedValue(undefined);
    tenantService.findOne.mockResolvedValue({ id: TENANT, name: "Acme" });
    client.signup.mockResolvedValue({ token: "jwt", tenantId: "fp_ten" });
    client.login.mockResolvedValue({ token: "jwt", tenantId: "fp_ten" });
    client.listEnvironments.mockResolvedValue([
      { id: "env_prod", name: "Prod", type: "production" },
      { id: "env_dev", name: "Sandbox", type: "development" },
    ]);
    client.createApiKey.mockResolvedValue("sk_plain");
    flexpriceService.saveKey.mockResolvedValue({ queued: 0, saved: true });
    flexpriceService.withKeyLock.mockImplementation(async (_id: string, fn: () => unknown) => fn());
  });

  it("signs up, creates a key in the development environment and saves it", async () => {
    const result = await syncer.sync(ctx(2));
    const password = derivePassword(KEY, TENANT);
    expect(client.signup).toHaveBeenCalledWith({ email: EMAIL, password, tenantName: "Acme" });
    expect(client.createApiKey).toHaveBeenCalledWith("jwt", "env_dev", "lofibill-2");
    expect(flexpriceService.saveKey).toHaveBeenCalledWith(TENANT, "sk_plain", { ifAbsent: true });
    expect(result).toEqual({ flexpriceId: "fp_ten", meta: { environment_id: "env_dev" } });
  });

  it("logs in when the signup email is already taken (a retry after a crash)", async () => {
    client.signup.mockRejectedValue(new FlexpriceConflictError("exists"));
    const result = await syncer.sync(ctx());
    expect(client.login).toHaveBeenCalledWith({
      email: EMAIL,
      password: derivePassword(KEY, TENANT),
    });
    expect(flexpriceService.saveKey).toHaveBeenCalledWith(TENANT, "sk_plain", { ifAbsent: true });
    expect(result.flexpriceId).toBe("fp_ten");
  });

  it("leaves a key that staff already pasted alone and calls Flexprice not at all", async () => {
    tenantService.getFlexpriceKey.mockResolvedValue("v1.cipher");
    await expect(syncer.sync(ctx())).resolves.toEqual({ flexpriceId: "existing-key", meta: {} });
    expect(client.signup).not.toHaveBeenCalled();
    expect(flexpriceService.saveKey).not.toHaveBeenCalled();
  });

  it("checkpoints the Flexprice tenant and environment right after the key is saved", async () => {
    const context = ctx();
    await syncer.sync(context);
    expect(context.checkpoint).toHaveBeenCalledWith({
      flexpriceId: "fp_ten",
      meta: { environment_id: "env_dev" },
    });
  });

  it("leaves a key staff pasted during the run alone, and does not claim it as lofibill's", async () => {
    flexpriceService.saveKey.mockResolvedValue({ queued: 0, saved: false });
    const context = ctx();
    await expect(syncer.sync(context)).resolves.toEqual({ flexpriceId: "existing-key", meta: {} });
    expect(context.checkpoint).not.toHaveBeenCalled();
  });

  it("keeps what an earlier run recorded when its key is already saved", async () => {
    tenantService.getFlexpriceKey.mockResolvedValue("v1.cipher");
    const meta = { environment_id: "env_dev" };
    await expect(syncer.sync(ctx(1, { flexprice_id: "fp_ten", meta }))).resolves.toEqual({
      flexpriceId: "fp_ten",
      meta,
    });
  });

  it("retries later, as a transient failure, when another key operation holds the tenant's lock", async () => {
    flexpriceService.withKeyLock.mockRejectedValue(new KeyLockBusyError());
    await expect(syncer.sync(ctx())).rejects.toBeInstanceOf(FlexpriceTransientError);
    expect(client.signup).not.toHaveBeenCalled();
  });

  it("falls back to the first environment when none is a development one", async () => {
    client.listEnvironments.mockResolvedValue([{ id: "env_1", name: "Prod", type: "production" }]);
    const result = await syncer.sync(ctx());
    expect(client.createApiKey).toHaveBeenCalledWith("jwt", "env_1", "lofibill-0");
    expect(result.meta).toEqual({ environment_id: "env_1" });
  });

  it("fails permanently when the tenant has no environment", async () => {
    client.listEnvironments.mockResolvedValue([]);
    await expect(syncer.sync(ctx())).rejects.toBeInstanceOf(FlexpriceRejectedError);
    expect(client.createApiKey).not.toHaveBeenCalled();
  });

  it("derives a stable password that differs per tenant and per encryption key", () => {
    expect(derivePassword(KEY, TENANT)).toBe(derivePassword(KEY, TENANT));
    expect(derivePassword(KEY, TENANT)).not.toBe(derivePassword(KEY, `${TENANT}x`));
    expect(derivePassword(KEY, TENANT)).not.toBe(derivePassword(Buffer.alloc(32, 8), TENANT));
    expect(derivePassword(KEY, TENANT).length).toBeGreaterThanOrEqual(8);
  });
});
