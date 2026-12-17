import { Queue } from "bullmq";
import type { Kysely } from "kysely";
import { z } from "zod";

import { InjectQueue } from "@nestjs/bullmq";
import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
import type { Database } from "@/database/database.types.js";
import type { FlexpriceSync, SyncEntityType } from "@/database/types/flexprice-sync.table.js";

import { FlexpriceSyncRepository } from "./flexprice-sync.repository.js";

export const FLEXPRICE_QUEUE = "flexprice-sync";
export const SYNC_JOB = "sync";
export const SWEEP_JOB = "sweep";

export const syncJobDataSchema = z.object({
  syncId: z.uuid(),
  version: z.number().int().positive(),
});
export type SyncJobData = z.infer<typeof syncJobDataSchema>;

/**
 * Producer side of the Flexprice outbox. Callers `markDirty` inside their transaction, then
 * `dispatch` after it commits. The queue is only a wake-up: the row in Postgres is the truth, and
 * the sweeper re-dispatches due rows every 15 seconds, so a lost job (Redis down or flushed) only
 * delays the sync.
 */
@Injectable()
export class FlexpriceSyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(FlexpriceSyncService.name);
  private readonly enabled: boolean;

  constructor(
    private readonly repository: FlexpriceSyncRepository,
    @InjectQueue(FLEXPRICE_QUEUE) private readonly queue: Queue,
    configService: ConfigService<Env, true>
  ) {
    this.enabled = configService.get("FLEXPRICE_SYNC_ENABLED", { infer: true });
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.enabled) return;
    await this.queue.upsertJobScheduler("flexprice-sweep", { every: 15_000 }, { name: SWEEP_JOB });
  }

  /** Always writes the row, even with sync disabled, so turning sync on later finds every change. */
  markDirty(
    tenantId: string,
    type: SyncEntityType,
    entityId: string,
    executor?: Kysely<Database>
  ): Promise<FlexpriceSync> {
    return this.repository.markDirty(tenantId, type, entityId, executor);
  }

  /** Best effort, never throws: the sweeper picks up anything that fails to enqueue here. */
  async dispatch(row: Pick<FlexpriceSync, "id" | "version">): Promise<void> {
    if (!this.enabled) return;
    const data: SyncJobData = { syncId: row.id, version: row.version };
    try {
      await this.queue.add(SYNC_JOB, data, {
        // One job per version: re-dispatching the same version (sweeper) is a no-op in BullMQ.
        jobId: `${row.id}:${row.version}`,
        attempts: 1, // retry timing lives in Postgres (next_attempt_at), not in BullMQ
        removeOnComplete: true,
        removeOnFail: 1000,
      });
    } catch (error) {
      this.logger.warn(
        {
          syncId: row.id,
          version: row.version,
          outcome: "enqueue_failed",
          reason: (error as Error).name,
        },
        "Flexprice sync job not enqueued; the sweeper will retry"
      );
    }
  }

  /** Dispatches every due row (pending, free, tenant has a key). Returns how many. */
  async sweep(limit = 100): Promise<number> {
    const rows = await this.repository.listDue(limit);
    for (const row of rows) await this.dispatch(row);
    return rows.length;
  }
}
