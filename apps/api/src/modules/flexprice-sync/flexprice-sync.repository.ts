import { type Kysely, sql } from "kysely";

import { Injectable } from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import type { Database } from "@/database/database.types.js";
import {
  type FlexpriceSync,
  SYNC_STATUSES,
  type SyncEntityType,
  type SyncStatus,
} from "@/database/types/flexprice-sync.table.js";

const now = sql<Date>`now()`;

/**
 * The `flexprice_sync` outbox. Staff-facing reads and writes are scoped by `tenant_id`. The worker's
 * methods (`claim`, `complete`, `retryLater`, `deferWithoutAttempt`, `failPermanently`) address a
 * row by its own id, and `findByEntity` and `listDue` work across tenants, because the worker
 * serves every tenant and only gets ids from rows it already read.
 */
@Injectable()
export class FlexpriceSyncRepository {
  constructor(private readonly databaseService: DatabaseService) {}

  /** Records that the entity changed: creates its row, or bumps the version and makes it due now. */
  markDirty(
    tenantId: string,
    type: SyncEntityType,
    entityId: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<FlexpriceSync> {
    return executor
      .insertInto("flexprice_sync")
      .values({ tenant_id: tenantId, entity_type: type, entity_id: entityId })
      .onConflict((conflict) =>
        conflict.columns(["entity_type", "entity_id"]).doUpdateSet((eb) => ({
          version: eb("flexprice_sync.version", "+", 1),
          status: "pending",
          attempts: 0,
          last_error: null,
          next_attempt_at: now,
        }))
      )
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  /**
   * Takes a lease on a pending row that has unsynced changes and is not leased by another worker.
   * One `UPDATE ... RETURNING`, so two workers can never both get the row.
   * `saveProgress` renews the lease; see its note on lease tokens.
   */
  claim(
    id: string,
    leaseSeconds: number,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<FlexpriceSync | undefined> {
    return executor
      .updateTable("flexprice_sync")
      .set({ locked_until: sql<Date>`now() + make_interval(secs => ${leaseSeconds})` })
      .where("id", "=", id)
      .where("status", "=", "pending")
      .whereRef("synced_version", "<", "version")
      .where((eb) => eb.or([eb("locked_until", "is", null), eb("locked_until", "<=", now)]))
      .returningAll()
      .executeTakeFirst();
  }

  /**
   * Records a successful push of `claimedVersion`. If the entity changed meanwhile, the row stays
   * pending and due now, so the newer version is pushed next.
   */
  async complete(
    id: string,
    claimedVersion: number,
    result: { flexpriceId: string; meta: Record<string, unknown> },
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<void> {
    await executor
      .updateTable("flexprice_sync")
      .set({
        flexprice_id: result.flexpriceId,
        meta: result.meta, // pg sends a plain object as JSON
        synced_version: claimedVersion,
        synced_at: now,
        status: sql<SyncStatus>`case when version = ${claimedVersion} then 'synced' else 'pending' end`,
        next_attempt_at: now,
        locked_until: null,
        last_error: null,
      })
      .where("id", "=", id)
      // A late worker whose lease expired, finishing after a newer version was synced, changes
      // nothing: its flexprice_id and meta are older, and synced_version must not go backwards.
      .where("synced_version", "<", claimedVersion)
      .execute();
  }

  /**
   * Records what a sync of `claimedVersion` already created in Flexprice, mid-sync, without
   * touching its status or versions, and renews the lease for `leaseSeconds`: a sync that keeps
   * making progress (every Flexprice write is followed by a checkpoint) never loses its row to
   * another worker. Returns false, changing nothing, once `claimedVersion` (or a newer one) is
   * synced: the caller is a stale worker whose lease expired and must stop.
   *
   * ponytail: without a lease token, a worker whose lease expired and was re-claimed by another
   * on the same version can still checkpoint (and renew) before either completes. The upgrade is
   * a token returned by `claim` and matched here and in the outcome methods.
   */
  async saveProgress(
    id: string,
    claimedVersion: number,
    progress: { flexpriceId: string; meta: Record<string, unknown> },
    leaseSeconds: number,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<boolean> {
    const result = await executor
      .updateTable("flexprice_sync")
      .set({
        flexprice_id: progress.flexpriceId,
        meta: progress.meta,
        locked_until: sql<Date>`now() + make_interval(secs => ${leaseSeconds})`,
      })
      .where("id", "=", id)
      .where("synced_version", "<", claimedVersion)
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  /**
   * Counts a failed attempt and puts the row off until `nextAttemptAt`. If the entity changed since
   * the claim (`version` moved past `claimedVersion`), the failure is for an old version: the row
   * stays as `markDirty` left it, unlocked and due now.
   */
  async retryLater(
    id: string,
    claimedVersion: number,
    error: string,
    nextAttemptAt: Date,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<void> {
    const current = sql<boolean>`version = ${claimedVersion}`;
    await executor
      .updateTable("flexprice_sync")
      .set({
        attempts: sql<number>`case when ${current} then attempts + 1 else attempts end`,
        last_error: sql<string | null>`case when ${current} then ${error} else last_error end`,
        next_attempt_at: sql<Date>`case when ${current} then ${nextAttemptAt}::timestamptz else now() end`,
        locked_until: null,
      })
      .where("id", "=", id)
      // A late report for a version another worker already synced (expired lease) changes nothing.
      .where("synced_version", "<", claimedVersion)
      .execute();
  }

  /** Puts the row off without counting an attempt (the tenant has no key yet, say). */
  async deferWithoutAttempt(
    id: string,
    nextAttemptAt: Date,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<void> {
    await executor
      .updateTable("flexprice_sync")
      .set({ next_attempt_at: nextAttemptAt, locked_until: null })
      .where("id", "=", id)
      .execute();
  }

  /**
   * Stops retrying until staff call `retry` or the entity changes again. If the entity changed since
   * the claim, the newer version may fix the error: the row stays pending, unlocked and due now.
   */
  async failPermanently(
    id: string,
    claimedVersion: number,
    error: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<void> {
    const current = sql<boolean>`version = ${claimedVersion}`;
    await executor
      .updateTable("flexprice_sync")
      .set({
        status: sql<SyncStatus>`case when ${current} then 'failed' else status end`,
        attempts: sql<number>`case when ${current} then attempts + 1 else attempts end`,
        last_error: sql<string | null>`case when ${current} then ${error} else last_error end`,
        next_attempt_at: sql<Date>`case when ${current} then next_attempt_at else now() end`,
        locked_until: null,
      })
      .where("id", "=", id)
      // A late report for a version another worker already synced (expired lease) changes nothing.
      .where("synced_version", "<", claimedVersion)
      .execute();
  }

  /** Pending rows that are due and free, for tenants that have a Flexprice key, oldest first. */
  listDue(
    limit: number,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<FlexpriceSync[]> {
    return (
      executor
        .selectFrom("flexprice_sync")
        .innerJoin("tenant", "tenant.id", "flexprice_sync.tenant_id")
        .selectAll("flexprice_sync")
        .where("flexprice_sync.status", "=", "pending")
        .where("flexprice_sync.next_attempt_at", "<=", now)
        .where((eb) =>
          eb.or([
            eb("flexprice_sync.locked_until", "is", null),
            eb("flexprice_sync.locked_until", "<=", now),
          ])
        )
        // The tenant row is what creates the key, so it runs without one; the rest wait for it.
        .where((eb) =>
          eb.or([
            eb("tenant.flexprice_api_key_encrypted", "is not", null),
            eb("flexprice_sync.entity_type", "=", "tenant"),
          ])
        )
        .orderBy("flexprice_sync.next_attempt_at")
        .limit(limit)
        .execute()
    );
  }

  /**
   * Runs `fn` while holding a Postgres advisory lock named `name`, so only one caller at a time
   * (across processes) is inside. `{ busy: true }` when someone else holds it: nothing runs.
   * The lock is held on one pooled connection for as long as `fn` runs.
   */
  withLock<T>(
    name: string,
    fn: () => Promise<T>
  ): Promise<{ busy: true } | { busy: false; value: T }> {
    return this.databaseService.withTransaction(async (trx) => {
      const { rows } = await sql<{ ok: boolean }>`
        select pg_try_advisory_xact_lock(hashtext(${name})) as ok`.execute(trx);
      if (!rows[0]?.ok) return { busy: true as const };
      return { busy: false as const, value: await fn() };
    });
  }

  /** Forgets that the tenant's stored key came from the tenant syncer (staff pasted another). */
  async clearKeyProvenance(tenantId: string): Promise<void> {
    await this.databaseService.kysely
      .updateTable("flexprice_sync")
      .set({ meta: sql`meta - 'environment_id'` })
      .where("entity_type", "=", "tenant")
      .where("entity_id", "=", tenantId)
      .execute();
  }

  findByEntity(
    type: SyncEntityType,
    entityId: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<FlexpriceSync | undefined> {
    return executor
      .selectFrom("flexprice_sync")
      .selectAll()
      .where("entity_type", "=", type)
      .where("entity_id", "=", entityId)
      .executeTakeFirst();
  }

  findById(
    tenantId: string,
    id: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<FlexpriceSync | undefined> {
    return executor
      .selectFrom("flexprice_sync")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("id", "=", id)
      .executeTakeFirst();
  }

  /** Ordered by id (UUIDv7, so by creation time). `afterId` is the cursor. */
  listByTenant(
    tenantId: string,
    opts: { status?: SyncStatus; afterId?: string; limit: number },
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<FlexpriceSync[]> {
    let query = executor.selectFrom("flexprice_sync").selectAll().where("tenant_id", "=", tenantId);
    if (opts.status) query = query.where("status", "=", opts.status);
    if (opts.afterId) query = query.where("id", ">", opts.afterId);
    return query.orderBy("id").limit(opts.limit).execute();
  }

  async countByStatus(
    tenantId: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<Record<SyncStatus, number>> {
    const rows = await executor
      .selectFrom("flexprice_sync")
      .select((eb) => ["status", eb.fn.countAll<number>().as("count")])
      .where("tenant_id", "=", tenantId)
      .groupBy("status")
      .execute();
    const counts = Object.fromEntries(SYNC_STATUSES.map((status) => [status, 0])) as Record<
      SyncStatus,
      number
    >;
    for (const row of rows) counts[row.status] = row.count;
    return counts;
  }

  /** Moves a failed row back to pending, due now. Returns false for any other row. */
  async retry(
    tenantId: string,
    id: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<boolean> {
    const result = await executor
      .updateTable("flexprice_sync")
      .set({ status: "pending", attempts: 0, last_error: null, next_attempt_at: now })
      .where("tenant_id", "=", tenantId)
      .where("id", "=", id)
      .where("status", "=", "failed")
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  /** Moves all of the tenant's failed rows back to pending, due now. Returns how many moved. */
  async retryAllFailed(
    tenantId: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<number> {
    const result = await executor
      .updateTable("flexprice_sync")
      .set({ status: "pending", attempts: 0, last_error: null, next_attempt_at: now })
      .where("tenant_id", "=", tenantId)
      .where("status", "=", "failed")
      .executeTakeFirst();
    return Number(result.numUpdatedRows);
  }

  /**
   * Moves the tenant's rows that failed because their parent had failed (the runner's
   * `parent <type> <id> failed`) back to pending, due now. Called when a parent is retried, so its
   * children follow. Returns how many moved.
   */
  async retryParentFailedChildren(
    tenantId: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<number> {
    const result = await executor
      .updateTable("flexprice_sync")
      .set({ status: "pending", attempts: 0, last_error: null, next_attempt_at: now })
      .where("tenant_id", "=", tenantId)
      .where("status", "=", "failed")
      .where("last_error", "like", "parent %")
      .executeTakeFirst();
    return Number(result.numUpdatedRows);
  }

  /**
   * Moves the tenant's failed rows whose `last_error` is exactly `error` back to pending, due now.
   * Returns how many moved.
   */
  async retryFailedWith(
    tenantId: string,
    error: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<number> {
    const result = await executor
      .updateTable("flexprice_sync")
      .set({ status: "pending", attempts: 0, last_error: null, next_attempt_at: now })
      .where("tenant_id", "=", tenantId)
      .where("status", "=", "failed")
      .where("last_error", "=", error)
      .executeTakeFirst();
    return Number(result.numUpdatedRows);
  }

  /**
   * Makes the tenant's pending rows due now, so the next sweep dispatches them: the ones put off
   * while it had no key, and any in backoff.
   */
  async makePendingDue(
    tenantId: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<void> {
    await executor
      .updateTable("flexprice_sync")
      .set({ next_attempt_at: now })
      .where("tenant_id", "=", tenantId)
      .where("status", "=", "pending")
      .execute();
  }

  /**
   * Creates a pending row for each of the tenant's features, plans and accounts that has none.
   * Returns how many were created.
   *
   * This reads the feature, plan and account tables directly, which other modules own: one
   * `INSERT ... SELECT` per table instead of calling their repositories, which would make those
   * modules and this one depend on each other.
   */
  async backfillTenant(
    tenantId: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<number> {
    let inserted = 0;
    // Archived features and plans and closed accounts are included on purpose: archiving or
    // closing isn't propagated to Flexprice, so their copies must still exist there.
    for (const table of ["feature", "plan", "account"] as const) {
      const result = await executor
        .insertInto("flexprice_sync")
        .columns(["tenant_id", "entity_type", "entity_id"])
        .expression((eb) =>
          eb
            .selectFrom(table)
            .select(["tenant_id", sql.lit(table).as("entity_type"), "id"])
            .where("tenant_id", "=", tenantId)
        )
        .onConflict((conflict) => conflict.columns(["entity_type", "entity_id"]).doNothing())
        .executeTakeFirst();
      inserted += Number(result.numInsertedOrUpdatedRows ?? 0n);
    }
    return inserted;
  }
}
