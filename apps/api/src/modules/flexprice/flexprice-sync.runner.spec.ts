import { Logger, NotFoundException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
import { encryptSecret } from "@/crypto/secret-box.js";
import type { FlexpriceSync } from "@/database/types/flexprice-sync.table.js";
import type { FlexpriceSyncRepository } from "@/modules/flexprice-sync/flexprice-sync.repository.js";
import type { TenantService } from "@/modules/tenant/tenant.service.js";

import type { FlexpriceClient } from "./flexprice.client.js";
import {
  FlexpriceAuthError,
  FlexpriceRejectedError,
  FlexpriceTransientError,
} from "./flexprice.errors.js";
import { FlexpriceSyncRunner } from "./flexprice-sync.runner.js";
import { ParentNotSyncedError, type Syncer, UnsupportedMappingError } from "./syncer.js";

const ENCRYPTION_KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const API_KEY = "fp_live_secret";
const TENANT = "0197e0a8-0000-7000-8000-000000000001";
const SYNC_ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e";
const PLAN_ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9f";
const FEATURE_ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8da0";
const NOW = new Date("2026-12-18T12:00:00.000Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);

const row = (overrides: Partial<FlexpriceSync> = {}): FlexpriceSync =>
  ({
    id: SYNC_ID,
    tenant_id: TENANT,
    entity_type: "plan",
    entity_id: PLAN_ID,
    flexprice_id: null,
    status: "pending",
    version: 3,
    synced_version: 2,
    attempts: 0,
    meta: {},
    ...overrides,
  }) as FlexpriceSync;

// `in` checks, not destructuring defaults: an explicit `undefined` means "none".
function setup(opts: { claimed?: FlexpriceSync; encryptedKey?: string; noSyncers?: boolean } = {}) {
  const claimed = "claimed" in opts ? opts.claimed : row();
  const encryptedKey =
    "encryptedKey" in opts
      ? opts.encryptedKey
      : encryptSecret(API_KEY, Buffer.from(ENCRYPTION_KEY, "base64"));
  let leased = false;
  const repository = {
    // Mirrors the lease: a second claim before an outcome is recorded returns nothing.
    claim: vi.fn(async () => {
      if (leased || !claimed) return undefined;
      leased = true;
      return { ...claimed };
    }),
    complete: vi.fn(),
    retryLater: vi.fn(),
    deferWithoutAttempt: vi.fn(),
    failPermanently: vi.fn(),
    findByEntity: vi.fn(),
    markDirty: vi.fn(),
    retryFailedWith: vi.fn(),
    saveProgress: vi.fn(),
  };
  const tenantService = { getFlexpriceKey: vi.fn(async () => encryptedKey) };
  const client = {} as FlexpriceClient;
  const syncer = { sync: vi.fn<Syncer["sync"]>() };
  const syncers = opts.noSyncers
    ? {}
    : { account: syncer, feature: syncer, plan: syncer, subscription: syncer, tenant: syncer };
  const config = { get: () => ENCRYPTION_KEY } as unknown as ConfigService<Env, true>;
  const runner = new FlexpriceSyncRunner(
    repository as unknown as FlexpriceSyncRepository,
    tenantService as unknown as TenantService,
    client,
    config,
    syncers
  );
  runner.now = () => NOW;
  return { runner, repository, tenantService, syncer, client };
}

describe("FlexpriceSyncRunner.run", () => {
  it("completes a row on success", async () => {
    const { runner, repository, syncer, client } = setup();
    syncer.sync.mockResolvedValue({ flexpriceId: "plan_1", meta: { prices: ["p1"] } });
    await runner.run(SYNC_ID);
    expect(repository.claim).toHaveBeenCalledWith(SYNC_ID, 120);
    expect(syncer.sync).toHaveBeenCalledWith(
      expect.objectContaining({
        row: expect.objectContaining({ id: SYNC_ID }),
        apiKey: API_KEY,
        client,
      })
    );
    expect(repository.complete).toHaveBeenCalledWith(SYNC_ID, 3, {
      flexpriceId: "plan_1",
      meta: { prices: ["p1"] },
    });
  });

  it("gives syncers flexpriceIdOf from the other entity's row", async () => {
    const { runner, repository, syncer } = setup();
    repository.findByEntity.mockResolvedValueOnce({ flexprice_id: "feat_1" });
    repository.findByEntity.mockResolvedValueOnce(undefined);
    syncer.sync.mockImplementation(async (ctx) => {
      expect(await ctx.flexpriceIdOf("feature", FEATURE_ID)).toBe("feat_1");
      expect(await ctx.flexpriceIdOf("feature", FEATURE_ID)).toBeUndefined();
      return { flexpriceId: "plan_1", meta: {} };
    });
    await runner.run(SYNC_ID);
    expect(repository.findByEntity).toHaveBeenCalledWith("feature", FEATURE_ID);
    expect(repository.complete).toHaveBeenCalled();
  });

  it("gives syncers syncRowOf, the other entity's whole row", async () => {
    const { runner, repository, syncer } = setup();
    const other = row({ status: "synced", flexprice_id: "plan_1", meta: { priceId: "price_1" } });
    repository.findByEntity.mockResolvedValueOnce(other);
    syncer.sync.mockImplementation(async (ctx) => {
      expect(await ctx.syncRowOf("plan", PLAN_ID)).toBe(other);
      return { flexpriceId: "sub_1", meta: {} };
    });
    await runner.run(SYNC_ID);
    expect(repository.findByEntity).toHaveBeenCalledWith("plan", PLAN_ID);
    expect(repository.complete).toHaveBeenCalled();
  });

  it("gives syncers checkpoint, which saves progress on the claimed row", async () => {
    const { runner, repository, syncer } = setup();
    repository.saveProgress.mockResolvedValue(true);
    syncer.sync.mockImplementation(async (ctx) => {
      await ctx.checkpoint({ flexpriceId: "plan_1", meta: { planId: "plan_1" } });
      throw new FlexpriceTransientError("boom");
    });
    await runner.run(SYNC_ID);
    // The lease is renewed for the same length claim took, so a progressing sync keeps it.
    const leaseSeconds = (repository.claim.mock.calls[0] as unknown[] | undefined)?.[1];
    expect(repository.saveProgress).toHaveBeenCalledWith(
      SYNC_ID,
      3,
      { flexpriceId: "plan_1", meta: { planId: "plan_1" } },
      leaseSeconds
    );
    expect(leaseSeconds).toBeGreaterThan(0);
    expect(repository.retryLater).toHaveBeenCalled();
  });

  it("a lost checkpoint aborts the sync before the next client call and records no outcome", async () => {
    const { runner, repository, syncer } = setup();
    // Another worker already completed this version: the stale worker's checkpoint is refused.
    repository.saveProgress.mockResolvedValue(false);
    const nextCall = vi.fn();
    syncer.sync.mockImplementation(async (ctx) => {
      await ctx.checkpoint({ flexpriceId: "plan_1", meta: { planId: "plan_1" } });
      nextCall();
      return { flexpriceId: "plan_1", meta: {} };
    });
    const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    await runner.run(SYNC_ID);
    expect(nextCall).not.toHaveBeenCalled();
    expect(repository.complete).not.toHaveBeenCalled();
    expect(repository.retryLater).not.toHaveBeenCalled();
    expect(repository.failPermanently).not.toHaveBeenCalled();
    expect(repository.deferWithoutAttempt).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "stale", entity_id: PLAN_ID }),
      expect.any(String)
    );
    warn.mockRestore();
  });

  it("skips a row that claim returns nothing for", async () => {
    const { runner, repository, tenantService, syncer } = setup({ claimed: undefined });
    await runner.run(SYNC_ID);
    expect(tenantService.getFlexpriceKey).not.toHaveBeenCalled();
    expect(syncer.sync).not.toHaveBeenCalled();
    expect(repository.deferWithoutAttempt).not.toHaveBeenCalled();
  });

  it("runs a tenant row without a stored key, passing no api key", async () => {
    const { runner, repository, syncer } = setup({
      claimed: row({ entity_type: "tenant", entity_id: TENANT }),
      encryptedKey: undefined,
    });
    syncer.sync.mockResolvedValue({ flexpriceId: "fp_ten", meta: {} });
    await runner.run(SYNC_ID);
    expect(syncer.sync).toHaveBeenCalledWith(expect.objectContaining({ apiKey: "" }));
    expect(repository.deferWithoutAttempt).not.toHaveBeenCalled();
    expect(repository.complete).toHaveBeenCalledWith(SYNC_ID, 3, {
      flexpriceId: "fp_ten",
      meta: {},
    });
  });

  it("defers 5 minutes without an attempt when the tenant has no key", async () => {
    const { runner, repository, tenantService, syncer } = setup({ encryptedKey: undefined });
    await runner.run(SYNC_ID);
    expect(tenantService.getFlexpriceKey).toHaveBeenCalledWith(TENANT);
    expect(syncer.sync).not.toHaveBeenCalled();
    expect(repository.deferWithoutAttempt).toHaveBeenCalledWith(SYNC_ID, later(5 * 60_000));
    expect(repository.retryLater).not.toHaveBeenCalled();
  });

  it("schedules exponential backoff 10s then 20s on transient errors", async () => {
    const first = setup({ claimed: row({ attempts: 0 }) });
    first.syncer.sync.mockRejectedValue(new FlexpriceTransientError("Flexprice responded 503"));
    await first.runner.run(SYNC_ID);
    expect(first.repository.retryLater).toHaveBeenCalledWith(
      SYNC_ID,
      3,
      "Flexprice responded 503",
      later(10_000)
    );

    const second = setup({ claimed: row({ attempts: 1 }) });
    second.syncer.sync.mockRejectedValue(new FlexpriceTransientError("Flexprice responded 503"));
    await second.runner.run(SYNC_ID);
    expect(second.repository.retryLater).toHaveBeenCalledWith(
      SYNC_ID,
      3,
      "Flexprice responded 503",
      later(20_000)
    );
  });

  it("caps the backoff at one hour", async () => {
    const { runner, repository, syncer } = setup({ claimed: row({ attempts: 10 }) });
    syncer.sync.mockRejectedValue(new FlexpriceTransientError("timeout"));
    await runner.run(SYNC_ID);
    expect(repository.retryLater).toHaveBeenCalledWith(SYNC_ID, 3, "timeout", later(3_600_000));
  });

  it("uses retryAfterMs when it is larger than the backoff", async () => {
    const { runner, repository, syncer } = setup();
    syncer.sync.mockRejectedValue(new FlexpriceTransientError("Flexprice responded 429", 45_000));
    await runner.run(SYNC_ID);
    expect(repository.retryLater).toHaveBeenCalledWith(
      SYNC_ID,
      3,
      "Flexprice responded 429",
      later(45_000)
    );
  });

  it("fails permanently after 12 attempts", async () => {
    const { runner, repository, syncer } = setup({ claimed: row({ attempts: 11 }) });
    syncer.sync.mockRejectedValue(new FlexpriceTransientError("Flexprice responded 502"));
    await runner.run(SYNC_ID);
    expect(repository.failPermanently).toHaveBeenCalledWith(SYNC_ID, 3, "Flexprice responded 502");
    expect(repository.retryLater).not.toHaveBeenCalled();
  });

  it("fails permanently on auth, rejected and unsupported mapping errors without retry", async () => {
    for (const error of [
      new FlexpriceAuthError("Flexprice responded 401"),
      new FlexpriceRejectedError("Flexprice responded 409", 409),
      new UnsupportedMappingError("Weekly reset is not supported"),
      new NotFoundException("Plan not found"),
    ]) {
      const { runner, repository, syncer } = setup();
      syncer.sync.mockRejectedValue(error);
      await runner.run(SYNC_ID);
      expect(repository.failPermanently).toHaveBeenCalledWith(SYNC_ID, 3, error.message);
      expect(repository.retryLater).not.toHaveBeenCalled();
    }
  });

  it("defers 5 minutes without an attempt when no syncer handles the entity type", async () => {
    const log = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    try {
      const { runner, repository } = setup({
        claimed: row({ entity_type: "account" }),
        noSyncers: true,
      });
      await runner.run(SYNC_ID);
      expect(repository.deferWithoutAttempt).toHaveBeenCalledWith(SYNC_ID, later(5 * 60_000));
      expect(repository.failPermanently).not.toHaveBeenCalled();
      expect(repository.retryLater).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: "deferred_no_syncer", entity_type: "account" }),
        expect.any(String)
      );
    } finally {
      log.mockRestore();
    }
  });

  it("treats an unexpected error as transient", async () => {
    const { runner, repository, syncer } = setup();
    syncer.sync.mockRejectedValue(new TypeError("cannot read x of undefined"));
    await expect(runner.run(SYNC_ID)).resolves.toBeUndefined();
    expect(repository.retryLater).toHaveBeenCalledWith(
      SYNC_ID,
      3,
      "Unexpected error (TypeError)",
      later(10_000)
    );
  });

  it("defers 30s without an attempt and marks the parent dirty on ParentNotSyncedError", async () => {
    const { runner, repository, syncer } = setup();
    syncer.sync.mockRejectedValue(new ParentNotSyncedError("feature", FEATURE_ID));
    repository.findByEntity.mockResolvedValue(undefined);
    await runner.run(SYNC_ID);
    expect(repository.findByEntity).toHaveBeenCalledWith("feature", FEATURE_ID);
    expect(repository.markDirty).toHaveBeenCalledWith(TENANT, "feature", FEATURE_ID);
    expect(repository.deferWithoutAttempt).toHaveBeenCalledWith(SYNC_ID, later(30_000));
    expect(repository.retryLater).not.toHaveBeenCalled();
  });

  it("defers 30s without marking dirty when the parent row is pending", async () => {
    const { runner, repository, syncer } = setup();
    syncer.sync.mockRejectedValue(new ParentNotSyncedError("feature", FEATURE_ID));
    repository.findByEntity.mockResolvedValue(row({ entity_type: "feature", status: "pending" }));
    await runner.run(SYNC_ID);
    expect(repository.markDirty).not.toHaveBeenCalled();
    expect(repository.deferWithoutAttempt).toHaveBeenCalledWith(SYNC_ID, later(30_000));
    expect(repository.failPermanently).not.toHaveBeenCalled();
  });

  it("fails the child permanently when the parent row has failed", async () => {
    const { runner, repository, syncer } = setup();
    syncer.sync.mockRejectedValue(new ParentNotSyncedError("feature", FEATURE_ID));
    repository.findByEntity.mockResolvedValue(row({ entity_type: "feature", status: "failed" }));
    await runner.run(SYNC_ID);
    expect(repository.failPermanently).toHaveBeenCalledWith(
      SYNC_ID,
      3,
      `parent feature ${FEATURE_ID} failed`
    );
    expect(repository.retryFailedWith).not.toHaveBeenCalled();
    expect(repository.markDirty).not.toHaveBeenCalled();
    expect(repository.deferWithoutAttempt).not.toHaveBeenCalled();
    expect(repository.retryLater).not.toHaveBeenCalled();
  });

  it("requeues the child when its parent recovered while the child was being failed", async () => {
    const { runner, repository, syncer } = setup();
    syncer.sync.mockRejectedValue(new ParentNotSyncedError("feature", FEATURE_ID));
    repository.findByEntity.mockResolvedValueOnce(
      row({ entity_type: "feature", status: "failed" })
    );
    repository.findByEntity.mockResolvedValueOnce(
      row({ entity_type: "feature", status: "synced" })
    );
    await runner.run(SYNC_ID);
    expect(repository.retryFailedWith).toHaveBeenCalledExactlyOnceWith(
      TENANT,
      `parent feature ${FEATURE_ID} failed`
    );
    // The parent is re-read after the child is failed: before, the same race would be open.
    expect(repository.failPermanently).toHaveBeenCalledBefore(repository.retryFailedWith);
    const [failed] = repository.failPermanently.mock.invocationCallOrder;
    const [, reread] = repository.findByEntity.mock.invocationCallOrder;
    expect(reread).toBeGreaterThan(failed as number);
  });

  it.each(["feature", "plan", "account"] as const)(
    "requeues the children that failed on a %s once it is synced",
    async (type) => {
      const { runner, repository, syncer } = setup({ claimed: row({ entity_type: type }) });
      syncer.sync.mockResolvedValue({ flexpriceId: "fp_1", meta: {} });
      await runner.run(SYNC_ID);
      expect(repository.retryFailedWith).toHaveBeenCalledExactlyOnceWith(
        TENANT,
        `parent ${type} ${PLAN_ID} failed`
      );
      expect(repository.complete).toHaveBeenCalledBefore(repository.retryFailedWith);
    }
  );

  it("requeues nothing after an entity that is nobody's parent", async () => {
    const { runner, repository, syncer } = setup({ claimed: row({ entity_type: "subscription" }) });
    syncer.sync.mockResolvedValue({ flexpriceId: "sub_1", meta: {} });
    await runner.run(SYNC_ID);
    expect(repository.complete).toHaveBeenCalled();
    expect(repository.retryFailedWith).not.toHaveBeenCalled();
  });

  it("keeps a synced row synced when requeuing its children fails", async () => {
    const errorLog = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    try {
      const { runner, repository, syncer } = setup();
      syncer.sync.mockResolvedValue({ flexpriceId: "plan_1", meta: {} });
      repository.retryFailedWith.mockRejectedValue(new Error("connection terminated"));
      await expect(runner.run(SYNC_ID)).resolves.toBeUndefined();
      expect(repository.complete).toHaveBeenCalled();
      expect(repository.retryLater).not.toHaveBeenCalled();
      expect(repository.failPermanently).not.toHaveBeenCalled();
      expect(errorLog).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: "requeue_children_failed", entity_id: PLAN_ID }),
        expect.any(String)
      );
    } finally {
      errorLog.mockRestore();
    }
  });

  it("lets an error recording success escape without recording a failure", async () => {
    const { runner, repository, syncer } = setup();
    syncer.sync.mockResolvedValue({ flexpriceId: "plan_1", meta: {} });
    repository.complete.mockRejectedValue(new Error("connection terminated"));
    await expect(runner.run(SYNC_ID)).rejects.toThrow("connection terminated");
    expect(repository.retryLater).not.toHaveBeenCalled();
    expect(repository.failPermanently).not.toHaveBeenCalled();
  });

  it("logs an unexpected error's name and stack frames but never its message", async () => {
    const errorLog = vi.spyOn(Logger.prototype, "error").mockImplementation(() => {});
    try {
      const { runner, repository, syncer } = setup();
      syncer.sync.mockRejectedValue(new TypeError("token fragment fp_live_secret"));
      await runner.run(SYNC_ID);
      expect(errorLog).toHaveBeenCalledWith(
        expect.objectContaining({ reason: "TypeError", stack: expect.stringContaining("    at ") }),
        expect.any(String)
      );
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain("fp_live_secret");
      expect(JSON.stringify(repository.retryLater.mock.calls)).not.toContain("fp_live_secret");
    } finally {
      errorLog.mockRestore();
    }
  });

  it("a second run while the lease is held does nothing", async () => {
    const { runner, repository, syncer } = setup();
    let release!: () => void;
    syncer.sync.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ flexpriceId: "plan_1", meta: {} });
        })
    );
    const first = runner.run(SYNC_ID);
    await vi.waitFor(() => expect(syncer.sync).toHaveBeenCalledTimes(1));
    await runner.run(SYNC_ID);
    expect(syncer.sync).toHaveBeenCalledTimes(1);
    release();
    await first;
    expect(repository.complete).toHaveBeenCalledTimes(1);
  });

  it("the claimed version is what gets completed even if the version moved on mid-sync", async () => {
    const { runner, repository, syncer } = setup();
    syncer.sync.mockImplementation(async (ctx) => {
      ctx.row.version = 4; // a staff edit lands while the push is in flight
      return { flexpriceId: "plan_1", meta: {} };
    });
    await runner.run(SYNC_ID);
    expect(repository.complete).toHaveBeenCalledWith(SYNC_ID, 3, {
      flexpriceId: "plan_1",
      meta: {},
    });
  });
});
