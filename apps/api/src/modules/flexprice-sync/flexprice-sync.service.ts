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
const SWEEP_SCHEDULER = "flexprice-sweep";
/** Longest `dispatch` waits for Redis before leaving the row to the sweeper. */
export const DISPATCH_TIMEOUT_MS = 2000;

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

  /**
   * Schedules the sweeper, or (sync turned off) stops one registered by an earlier run. Not
   * awaited: while Redis is down ioredis holds the command (maxRetriesPerRequest is null), and boot
   * must not wait on it. A failure is logged; the next boot tries again.
   */
  async onApplicationBootstrap(): Promise<void> {
    const outcome = this.enabled ? "sweeper_schedule_failed" : "sweeper_removal_failed";
    Promise.resolve()
      .then(
        (): Promise<unknown> =>
          this.enabled
            ? this.queue.upsertJobScheduler(
                SWEEP_SCHEDULER,
                { every: 15_000 },
                { name: SWEEP_JOB, opts: { removeOnComplete: true, removeOnFail: 100 } }
              )
            : this.queue.removeJobScheduler(SWEEP_SCHEDULER)
      )
      .catch((error: unknown) =>
        this.logger.warn(
          { outcome, ...describeError(error) },
          "Could not schedule or remove the Flexprice sweeper"
        )
      );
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
    // While Redis is down, ioredis holds the command in its offline queue (maxRetriesPerRequest is
    // null), so `add` neither fails nor resolves. Stop waiting after DISPATCH_TIMEOUT_MS so a
    // request never hangs. If the held `add` lands later, or the sweeper re-dispatches, the jobId
    // (one per syncId and version) makes BullMQ ignore the second add.
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<{ outcome: "enqueue_timeout" }>((resolve) => {
      timer = setTimeout(() => resolve({ outcome: "enqueue_timeout" }), DISPATCH_TIMEOUT_MS);
    });
    // Wrapped so a synchronous throw from `add` is caught too: dispatch must never throw.
    const add = Promise.resolve()
      .then(() =>
        this.queue.add(SYNC_JOB, data, {
          // BullMQ rejects a custom id with ":" in it, hence "-v".
          jobId: `${row.id}-v${row.version}`,
          attempts: 1, // retry timing lives in Postgres (next_attempt_at), not in BullMQ
          removeOnComplete: true,
          // A kept failed job would make BullMQ ignore a later add of the same id, so the sweeper
          // could never re-dispatch that version. The failure is recorded on the row instead.
          removeOnFail: true,
        })
      )
      .then(
        () => undefined,
        (error: unknown) => ({ outcome: "enqueue_failed", ...describeError(error) })
      );
    try {
      const failure = await Promise.race([add, timeout]);
      if (!failure) return;
      this.logger.warn(
        { syncId: row.id, version: row.version, ...failure },
        "Flexprice sync job not enqueued; the sweeper will retry"
      );
    } finally {
      clearTimeout(timer);
    }
  }

  /** Dispatches every due row (pending, free, tenant has a key). Returns how many. */
  async sweep(limit = 100): Promise<number> {
    const rows = await this.repository.listDue(limit);
    for (const row of rows) await this.dispatch(row);
    return rows.length;
  }
}

/** Redis and BullMQ errors carry no payloads; the message is cut short anyway. */
function describeError(error: unknown): { reason: string; message: string } {
  return error instanceof Error
    ? { reason: error.name, message: error.message.slice(0, 200) }
    : { reason: "unknown", message: String(error).slice(0, 200) };
}
