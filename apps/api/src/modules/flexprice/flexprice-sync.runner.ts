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
import { ParentNotSyncedError, SYNCERS, type Syncer, UnsupportedMappingError } from "./syncer.js";

const LEASE_SECONDS = 120;
const NO_KEY_DELAY_MS = 5 * 60_000;
const PARENT_DELAY_MS = 30_000;
const BASE_BACKOFF_MS = 10_000;
const MAX_BACKOFF_MS = 60 * 60_000;
const MAX_ATTEMPTS = 12;

/**
 * Pushes one `flexprice_sync` row to Flexprice: claims it, runs the entity type's syncer with the
 * tenant's key, and records the outcome against the claimed version. Never throws for an outcome;
 * only a failure to read or write the row itself escapes (the lease expires and the sweeper retries).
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

    const encrypted = await this.tenantService.getFlexpriceKey(row.tenant_id);
    if (!encrypted) {
      await this.repository.deferWithoutAttempt(row.id, this.after(NO_KEY_DELAY_MS));
      this.log(row, attempt, "deferred_no_key");
      return;
    }

    try {
      const syncer = this.syncers[row.entity_type];
      if (!syncer) throw new UnsupportedMappingError(`No syncer for ${row.entity_type}`);
      const result = await syncer.sync({
        row,
        apiKey: decryptSecret(encrypted, this.encryptionKey),
        client: this.client,
        flexpriceIdOf: async (type, entityId) =>
          (await this.repository.findByEntity(type, entityId))?.flexprice_id ?? undefined,
      });
      await this.repository.complete(row.id, version, result);
      this.log(row, attempt, "synced");
    } catch (error) {
      await this.recordFailure(row, version, attempt, error);
    }
  }

  private async recordFailure(
    row: FlexpriceSync,
    version: number,
    attempt: number,
    error: unknown
  ): Promise<void> {
    if (error instanceof ParentNotSyncedError) {
      if (!(await this.repository.findByEntity(error.type, error.entityId))) {
        await this.repository.markDirty(row.tenant_id, error.type, error.entityId);
      }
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
    this.log(row, attempt, transient ? "retry" : "retry_unexpected_error");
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
    } else if (outcome === "retry_unexpected_error") {
      this.logger.error(fields, "Flexprice sync hit an unexpected error");
    } else {
      this.logger.warn(fields, "Flexprice sync did not complete");
    }
  }
}
