import { randomUUID } from "node:crypto";
import { Queue, Worker } from "bullmq";

import type { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
import { FlexpriceSyncProcessor } from "@/modules/flexprice/flexprice-sync.processor.js";
import type { FlexpriceSyncRunner } from "@/modules/flexprice/flexprice-sync.runner.js";
import type { FlexpriceSyncRepository } from "@/modules/flexprice-sync/flexprice-sync.repository.js";
import { FlexpriceSyncService } from "@/modules/flexprice-sync/flexprice-sync.service.js";

// A real BullMQ queue on the e2e Redis: a fake queue can't catch BullMQ rejecting a job id.
describe("FlexpriceSyncService.dispatch on a real queue (e2e, needs `pnpm api docker:up`)", () => {
  let queue: Queue;
  let service: FlexpriceSyncService;

  beforeEach(() => {
    queue = new Queue(`flexprice-sync-test-${randomUUID()}`, {
      connection: { url: process.env.REDIS_URL, maxRetriesPerRequest: null },
    });
    service = new FlexpriceSyncService({} as FlexpriceSyncRepository, queue, {
      get: () => true,
    } as unknown as ConfigService<Env, true>);
  });

  afterEach(async () => {
    await queue.obliterate({ force: true });
    await queue.close();
  });

  it("enqueues a job under the syncId and version", async () => {
    const id = randomUUID();
    await service.dispatch({ id, version: 2 });
    const job = await queue.getJob(`${id}-v2`);
    expect(job?.data).toEqual({ syncId: id, version: 2 });
  });

  it("keeps one job when the same version is dispatched twice", async () => {
    const id = randomUUID();
    await service.dispatch({ id, version: 1 });
    await service.dispatch({ id, version: 1 });
    expect(await queue.getJobCounts("wait")).toEqual({ wait: 1 });
  });

  it("bootstrap with sync enabled schedules the sweeper every 15 seconds", async () => {
    await service.onApplicationBootstrap();
    // Scheduling is not awaited by boot, so wait (bounded) for it to land.
    await vi.waitFor(async () =>
      expect(await queue.getJobScheduler("flexprice-sweep")).toMatchObject({ every: 15_000 })
    );
  });

  it("bootstrap with sync enabled starts the processor's worker", async () => {
    const connection = { url: process.env.REDIS_URL, maxRetriesPerRequest: null };
    const worker = new Worker(queue.name, async () => undefined, { connection, autorun: false });
    try {
      const processor = new FlexpriceSyncProcessor({} as FlexpriceSyncRunner, service, {
        get: () => true,
      } as unknown as ConfigService<Env, true>);
      // @nestjs/bullmq sets `_worker` when it registers the processor; a real Worker stands in.
      (processor as unknown as { _worker: Worker })._worker = worker;
      expect(worker.isRunning()).toBe(false);
      processor.onApplicationBootstrap();
      await vi.waitFor(() => expect(worker.isRunning()).toBe(true));
    } finally {
      await worker.close();
    }
  });
});
