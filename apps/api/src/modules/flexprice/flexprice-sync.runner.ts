import { Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";
import { decryptSecret } from "@/crypto/secret-box.js";
import type { FlexpriceSync, SyncEntityType } from "@/database/types/flexprice-sync.table.js";
import { FlexpriceSyncRepository } from "@/modules/flexprice-sync/flexprice-sync.repository.js";
import { TenantService } from "@/modules/tenant/tenant.service.js";

import { FlexpriceClient } from "./flexprice.client.js";
import {
  FlexpriceAuthError,
  FlexpriceRejectedError,
  FlexpriceTransientError,
} from "./flexprice.errors.js";
import {
  ParentNotSyncedError,
  StaleSyncError,
  SYNCERS,
  type Syncer,
  type SyncResult,
  UnsupportedMappingError,
} from "./syncer.js";

const LEASE_SECONDS = 120;
const NO_KEY_DELAY_MS = 5 * 60_000;
const NO_SYNCER_DELAY_MS = 5 * 60_000;
const PARENT_DELAY_MS = 30_000;
const BASE_BACKOFF_MS = 10_000;
const MAX_BACKOFF_MS = 60 * 60_000;
const MAX_ATTEMPTS = 12;

/** Entity types other rows wait on (ParentNotSyncedError). */
const PARENT_TYPES: readonly SyncEntityType[] = ["feature", "plan", "account"];

/** The `last_error` of a child that gave up on its parent. The parent's recovery finds it by this. */
const parentFailed = (type: SyncEntityType, entityId: string) =>
  `parent ${type} ${entityId} failed`;

/**
 * Pushes one `flexprice_sync` row to Flexprice: claims it, runs the entity type's syncer with the
 * tenant's key, and records the outcome against the claimed version. The lease lasts
 * LEASE_SECONDS and every checkpoint renews it, so a sync that keeps writing to Flexprice keeps
 * the row; only one stuck longer than a lease between checkpoints can lose it. Only errors from
 * the syncer become outcomes. Errors from claiming, reading the key or recording an outcome
 * (`complete` included) escape: the job fails, the lease expires and the sweeper retries the row.
 */
@Injectable()
export class FlexpriceSyncRunner {
  private readonly logger = new Logger(FlexpriceSyncRunner.name);
  private readonly encryptionKey: Buffer;
  /** Swappable in tests. */
  now: () => Date = () => new Date();

  constructor(
    private readonly repository: FlexpriceSyncRepository,
    private readonly tenantService: TenantService,
    private readonly client: FlexpriceClient,
    configService: ConfigService<Env, true>,
    @Inject(SYNCERS) private readonly syncers: Partial<Record<SyncEntityType, Syncer>>
  ) {
    // Required by the env schema whenever sync is enabled; the runner only runs then.
    const key = configService.get("FLEXPRICE_KEY_ENCRYPTION_KEY", { infer: true }) ?? "";
    this.encryptionKey = Buffer.from(key, "base64");
  }

  async run(syncId: string): Promise<void> {
    const row = await this.repository.claim(syncId, LEASE_SECONDS);
    if (!row) return;
    // The syncer may hold the row object; the outcome is always for the version claimed here.
    const version = row.version;
    const attempt = row.attempts + 1;

    // A tenant row creates the tenant's key, so it has none yet and its syncer takes no api key.
    const keyless = row.entity_type === "tenant";
    const encrypted = await this.tenantService.getFlexpriceKey(row.tenant_id);
    if (!encrypted && !keyless) {
      await this.repository.deferWithoutAttempt(row.id, this.after(NO_KEY_DELAY_MS));
      this.log(row, attempt, "deferred_no_key");
      return;
    }

    const syncer = this.syncers[row.entity_type];
    if (!syncer) {
      // A newer release wrote the row: it waits for a worker of that release.
      await this.repository.deferWithoutAttempt(row.id, this.after(NO_SYNCER_DELAY_MS));
      this.log(row, attempt, "deferred_no_syncer");
      return;
    }

    let result: SyncResult;
    try {
      result = await syncer.sync({
        row,
        apiKey: encrypted ? decryptSecret(encrypted, this.encryptionKey) : "",
        client: this.client,
        flexpriceIdOf: async (type, entityId) =>
          (await this.repository.findByEntity(type, entityId))?.flexprice_id ?? undefined,
        syncRowOf: (type, entityId) => this.repository.findByEntity(type, entityId),
        checkpoint: async (progress) => {
          if (!(await this.repository.saveProgress(row.id, version, progress, LEASE_SECONDS))) {
            throw new StaleSyncError();
          }
        },
      });
    } catch (error) {
      if (error instanceof StaleSyncError) {
        // A stale worker (expired lease): the row belongs to whoever synced it. Record nothing.
        this.log(row, attempt, "stale");
        return;
      }
      await this.recordFailure(row, version, attempt, error);
      return;
    }
    await this.repository.complete(row.id, version, result);
    this.log(row, attempt, "synced");
    if (PARENT_TYPES.includes(row.entity_type)) await this.requeueChildren(row, attempt);
  }

  /** The children that failed because this row had. The sweeper runs them. */
  private async requeueChildren(row: FlexpriceSync, attempt: number): Promise<void> {
    try {
      await this.repository.retryFailedWith(
        row.tenant_id,
        parentFailed(row.entity_type, row.entity_id)
      );
    } catch (error) {
      // The row itself is synced, so this must not fail its job. The children stay failed until
      // staff retry them.
      this.logUnexpected(row, attempt, error, "requeue_children_failed");
    }
  }

  private async recordFailure(
    row: FlexpriceSync,
    version: number,
    attempt: number,
    error: unknown
  ): Promise<void> {
    if (error instanceof ParentNotSyncedError) {
      const parent = await this.repository.findByEntity(error.type, error.entityId);
      if (parent?.status === "failed") {
        // Waiting could never end: the parent only moves again when staff retry or edit it. Its next
        // successful sync requeues this row.
        const message = parentFailed(error.type, error.entityId);
        await this.repository.failPermanently(row.id, version, message);
        this.log(row, attempt, "failed_parent");
        // The parent may have recovered since it was read, and requeued its children before this one
        // was marked failed.
        const current = await this.repository.findByEntity(error.type, error.entityId);
        if (current?.status !== "failed") {
          await this.repository.retryFailedWith(row.tenant_id, message);
        }
        return;
      }
      if (!parent) await this.repository.markDirty(row.tenant_id, error.type, error.entityId);
      await this.repository.deferWithoutAttempt(row.id, this.after(PARENT_DELAY_MS));
      this.log(row, attempt, "deferred_parent");
      return;
    }

    if (
      error instanceof FlexpriceAuthError ||
      error instanceof FlexpriceRejectedError ||
      error instanceof UnsupportedMappingError ||
      error instanceof NotFoundException
    ) {
      await this.repository.failPermanently(row.id, version, error.message);
      this.log(row, attempt, "failed");
      return;
    }

    // Transient, or unexpected (a bug, a bad ciphertext): retried with backoff either way. An
    // unexpected error's message may carry anything, so only its name is stored.
    const transient = error instanceof FlexpriceTransientError;
    if (!transient) this.logUnexpected(row, attempt, error);
    const message = transient
      ? error.message
      : `Unexpected error (${error instanceof Error ? error.name : "unknown"})`;
    if (attempt >= MAX_ATTEMPTS) {
      await this.repository.failPermanently(row.id, version, message);
      this.log(row, attempt, "failed");
      return;
    }
    const backoff = Math.min(BASE_BACKOFF_MS * 2 ** row.attempts, MAX_BACKOFF_MS);
    const delay = Math.max(backoff, (transient && error.retryAfterMs) || 0);
    await this.repository.retryLater(row.id, version, message, this.after(delay));
    this.log(row, attempt, "retry");
  }

  private after(ms: number): Date {
    return new Date(this.now().getTime() + ms);
  }

  /** Ids and the outcome only: never the key, a payload or an error message. */
  private log(row: FlexpriceSync, attempt: number, outcome: string): void {
    const fields = {
      tenant_id: row.tenant_id,
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      attempt,
      outcome,
    };
    if (outcome === "synced" || outcome.startsWith("deferred")) {
      this.logger.log(fields, "Flexprice sync");
    } else {
      this.logger.warn(fields, "Flexprice sync did not complete");
    }
  }

  /**
   * The error's name and stack frames, never its message (or the stack's first line, which repeats
   * it): a decrypt or driver error could carry fragments of a key or payload.
   */
  private logUnexpected(
    row: FlexpriceSync,
    attempt: number,
    error: unknown,
    outcome = "unexpected_error"
  ): void {
    const frames =
      error instanceof Error
        ? (error.stack ?? "")
            .split("\n")
            .filter((line) => line.startsWith("    at "))
            .join("\n")
        : "";
    this.logger.error(
      {
        tenant_id: row.tenant_id,
        entity_type: row.entity_type,
        entity_id: row.entity_id,
        attempt,
        outcome,
        reason: error instanceof Error ? error.name : "unknown",
        stack: frames,
      },
      "Flexprice sync hit an unexpected error"
    );
  }
}
