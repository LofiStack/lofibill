import type { Queue } from "bullmq";
import type { Kysely } from "kysely";

import { Logger } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
import type { Database } from "@/database/database.types.js";
import type { FlexpriceSync } from "@/database/types/flexprice-sync.table.js";

import type { FlexpriceSyncRepository } from "./flexprice-sync.repository.js";
import { DISPATCH_TIMEOUT_MS, FlexpriceSyncService } from "./flexprice-sync.service.js";

const TENANT = "0197e0a8-0000-7000-8000-000000000001";
const SYNC_ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e";
const ENTITY_ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9f";

const row = (overrides: Partial<FlexpriceSync> = {}): FlexpriceSync =>
  ({ id: SYNC_ID, tenant_id: TENANT, version: 3, ...overrides }) as FlexpriceSync;

describe("FlexpriceSyncService", () => {
  const repository = { markDirty: vi.fn(), listDue: vi.fn() };
  const queue = { add: vi.fn(), upsertJobScheduler: vi.fn(), removeJobScheduler: vi.fn() };
  const build = (enabled: boolean) =>
    new FlexpriceSyncService(
      repository as unknown as FlexpriceSyncRepository,
      queue as unknown as Queue,
      { get: () => enabled } as unknown as ConfigService<Env, true>
    );
  const service = build(true);

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("markDirty delegates with the given executor", async () => {
    const trx = {} as Kysely<Database>;
    repository.markDirty.mockResolvedValue(row());
    await expect(service.markDirty(TENANT, "feature", ENTITY_ID, trx)).resolves.toEqual(row());
    expect(repository.markDirty).toHaveBeenCalledWith(TENANT, "feature", ENTITY_ID, trx);
  });

  it("dispatch adds a job with jobId syncId-vversion", async () => {
    await service.dispatch({ id: SYNC_ID, version: 3 });
    expect(queue.add).toHaveBeenCalledWith(
      "sync",
      { syncId: SYNC_ID, version: 3 },
      { jobId: `${SYNC_ID}-v3`, attempts: 1, removeOnComplete: true, removeOnFail: true }
    );
  });

  it("dispatch swallows a queue error and does not throw", async () => {
    queue.add.mockRejectedValue(new Error("ECONNREFUSED"));
    await expect(service.dispatch({ id: SYNC_ID, version: 3 })).resolves.toBeUndefined();
  });

  describe("during a Redis outage", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("dispatch returns after the timeout when queue.add never settles", async () => {
      queue.add.mockReturnValue(new Promise(() => {}));
      let settled = false;
      const pending = service.dispatch({ id: SYNC_ID, version: 3 }).then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(DISPATCH_TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toBeUndefined();
      expect(settled).toBe(true);
    });

    it("a late add after the timeout neither throws nor adds a second job", async () => {
      let resolveAdd!: () => void;
      queue.add.mockReturnValue(new Promise<void>((resolve) => (resolveAdd = resolve)));
      const pending = service.dispatch({ id: SYNC_ID, version: 3 });
      await vi.advanceTimersByTimeAsync(DISPATCH_TIMEOUT_MS);
      await expect(pending).resolves.toBeUndefined();
      resolveAdd();
      await vi.runAllTimersAsync();
      expect(queue.add).toHaveBeenCalledTimes(1);
      expect(queue.add).toHaveBeenCalledWith(
        "sync",
        { syncId: SYNC_ID, version: 3 },
        expect.objectContaining({ jobId: `${SYNC_ID}-v3` })
      );
    });

    it("clears the timer when add settles first", async () => {
      queue.add.mockResolvedValue(undefined);
      await service.dispatch({ id: SYNC_ID, version: 3 });
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it("dispatch does nothing when sync is disabled", async () => {
    await build(false).dispatch({ id: SYNC_ID, version: 3 });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("sweep dispatches every due row and returns the count", async () => {
    const second = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8da0";
    repository.listDue.mockResolvedValue([row(), row({ id: second, version: 1 })]);
    await expect(service.sweep(50)).resolves.toBe(2);
    expect(repository.listDue).toHaveBeenCalledWith(50);
    expect(queue.add).toHaveBeenCalledTimes(2);
    expect(queue.add).toHaveBeenCalledWith(
      "sync",
      { syncId: second, version: 1 },
      expect.objectContaining({ jobId: `${second}-v1` })
    );
  });

  it("sweep dispatches nothing for a tenant without a key", async () => {
    // The fake mirrors listDue's contract: rows of tenants without a Flexprice key are never due.
    const keyed = new Set([TENANT]);
    const rows = [row(), row({ id: "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8da1", tenant_id: "no-key" })];
    repository.listDue.mockImplementation(async () => rows.filter((r) => keyed.has(r.tenant_id)));
    await expect(service.sweep()).resolves.toBe(1);
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith(
      "sync",
      { syncId: SYNC_ID, version: 3 },
      expect.anything()
    );

    keyed.clear();
    queue.add.mockClear();
    await expect(service.sweep()).resolves.toBe(0);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("registers the sweeper on bootstrap only when enabled", async () => {
    queue.removeJobScheduler.mockResolvedValue(true);
    await build(false).onApplicationBootstrap();
    expect(queue.upsertJobScheduler).not.toHaveBeenCalled();
    await service.onApplicationBootstrap();
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      "flexprice-sweep",
      { every: 15_000 },
      { name: "sweep", opts: { removeOnComplete: true, removeOnFail: 100 } }
    );
  });

  it("boot does not wait for the sweeper schedule while Redis is down", async () => {
    // ioredis holds commands while Redis is down, so the call neither fails nor resolves.
    queue.upsertJobScheduler.mockReturnValue(new Promise(() => {}));
    let booted = false;
    void Promise.resolve(service.onApplicationBootstrap()).then(() => {
      booted = true;
    });
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(booted).toBe(true);
  });

  it("a failing sweeper schedule is logged and does not fail boot", async () => {
    const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    queue.upsertJobScheduler.mockRejectedValue(new Error("ECONNREFUSED"));
    await expect(Promise.resolve(service.onApplicationBootstrap())).resolves.toBeUndefined();
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: "sweeper_schedule_failed" }),
        expect.any(String)
      )
    );
    warn.mockRestore();
  });

  it("removes the sweeper on bootstrap when disabled", async () => {
    queue.removeJobScheduler.mockResolvedValue(true);
    await build(false).onApplicationBootstrap();
    expect(queue.removeJobScheduler).toHaveBeenCalledWith("flexprice-sweep");
  });

  it("a failing sweeper removal does not fail boot", async () => {
    queue.removeJobScheduler.mockRejectedValue(new Error("ECONNREFUSED"));
    await expect(build(false).onApplicationBootstrap()).resolves.toBeUndefined();
    queue.removeJobScheduler.mockImplementation(() => {
      throw new Error("sync throw");
    });
    await expect(build(false).onApplicationBootstrap()).resolves.toBeUndefined();
  });
});
