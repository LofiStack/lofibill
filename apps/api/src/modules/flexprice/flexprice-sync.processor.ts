import type { Job } from "bullmq";

import { Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
import {
  FLEXPRICE_QUEUE,
  FlexpriceSyncService,
  SWEEP_JOB,
  SYNC_JOB,
  syncJobDataSchema,
} from "@/modules/flexprice-sync/flexprice-sync.service.js";

import { FlexpriceSyncRunner } from "./flexprice-sync.runner.js";

/**
 * The BullMQ worker. `autorun: false` keeps it from taking jobs until bootstrap, where it starts
 * only if FLEXPRICE_SYNC_ENABLED is true. (@nestjs/bullmq still constructs the Worker and its Redis
 * connection either way; it just never fetches a job while sync is off.)
 */
@Processor(FLEXPRICE_QUEUE, { concurrency: 5, autorun: false })
export class FlexpriceSyncProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(FlexpriceSyncProcessor.name);
  private readonly enabled: boolean;

  constructor(
    private readonly runner: FlexpriceSyncRunner,
    private readonly syncService: FlexpriceSyncService,
    configService: ConfigService<Env, true>
  ) {
    super();
    this.enabled = configService.get("FLEXPRICE_SYNC_ENABLED", { infer: true });
  }

  onApplicationBootstrap(): void {
    if (!this.enabled) return;
    // `run` resolves only when the worker closes, so it is not awaited.
    this.worker
      .run()
      .catch((error: unknown) =>
        this.logger.error(
          { outcome: "worker_stopped", reason: error instanceof Error ? error.name : "unknown" },
          "Flexprice sync worker stopped"
        )
      );
  }

  async process(job: Job): Promise<void> {
    if (job.name === SWEEP_JOB) {
      await this.syncService.sweep();
      return;
    }
    const data = job.name === SYNC_JOB ? syncJobDataSchema.safeParse(job.data) : undefined;
    if (!data?.success) {
      // Retrying can't fix a bad payload; the sweeper re-dispatches any row that is still due.
      this.logger.warn({ job: job.name, outcome: "dropped_malformed" }, "Dropped a Flexprice job");
      return;
    }
    await this.runner.run(data.data.syncId);
  }
}
