import { randomUUID } from "node:crypto";
import { Queue } from "bullmq";

import type { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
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
});
