import type { Job, Worker } from "bullmq";

import type { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
import type { FlexpriceSyncService } from "@/modules/flexprice-sync/flexprice-sync.service.js";

import { FlexpriceSyncProcessor } from "./flexprice-sync.processor.js";
import type { FlexpriceSyncRunner } from "./flexprice-sync.runner.js";

const SYNC_ID = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e";

function setup(enabled = true) {
  const runner = { run: vi.fn() };
  const service = { sweep: vi.fn() };
  const processor = new FlexpriceSyncProcessor(
    runner as unknown as FlexpriceSyncRunner,
    service as unknown as FlexpriceSyncService,
    { get: () => enabled } as unknown as ConfigService<Env, true>
  );
  const worker = { run: vi.fn(async () => {}) };
  // WorkerHost's `worker` getter reads `_worker`, which @nestjs/bullmq sets at module init.
  (processor as unknown as { _worker: Partial<Worker> })._worker = worker;
  return { processor, runner, service, worker };
}

const job = (name: string, data: unknown) => ({ name, data }) as Job;

describe("FlexpriceSyncProcessor", () => {
  it("runs the runner for a sync job", async () => {
    const { processor, runner } = setup();
    await processor.process(job("sync", { syncId: SYNC_ID, version: 2 }));
    expect(runner.run).toHaveBeenCalledWith(SYNC_ID);
  });

  it("sweeps for a sweep job, whose data is empty", async () => {
    const { processor, runner, service } = setup();
    await processor.process(job("sweep", {}));
    expect(service.sweep).toHaveBeenCalled();
    expect(runner.run).not.toHaveBeenCalled();
  });

  it("drops a malformed sync payload without throwing", async () => {
    const { processor, runner } = setup();
    await expect(processor.process(job("sync", { syncId: "nope" }))).resolves.toBeUndefined();
    expect(runner.run).not.toHaveBeenCalled();
  });

  it("starts the worker on bootstrap only when sync is enabled", () => {
    const off = setup(false);
    off.processor.onApplicationBootstrap();
    expect(off.worker.run).not.toHaveBeenCalled();
    const on = setup(true);
    on.processor.onApplicationBootstrap();
    expect(on.worker.run).toHaveBeenCalled();
  });
});
