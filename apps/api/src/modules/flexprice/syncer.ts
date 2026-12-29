import type { FlexpriceSync, SyncEntityType } from "@/database/types/flexprice-sync.table.js";

import type { FlexpriceClient, FlexpriceId } from "./flexprice.client.js";
import { FlexpriceRejectedError } from "./flexprice.errors.js";

/** Injection token for the `Partial<Record<SyncEntityType, Syncer>>` map the runner dispatches on. */
export const SYNCERS = "FLEXPRICE_SYNCERS";

export interface SyncContext {
  row: FlexpriceSync;
  apiKey: string;
  client: FlexpriceClient;
  /** The Flexprice id of another entity, once it has been synced. */
  flexpriceIdOf(type: SyncEntityType, entityId: string): Promise<string | undefined>;
  /**
   * Another entity's whole sync row, for a syncer that needs its `status` or `meta`: an id is saved
   * before the entity has finished syncing.
   */
  syncRowOf(type: SyncEntityType, entityId: string): Promise<FlexpriceSync | undefined>;
  /**
   * Saves what now exists in Flexprice before the sync finishes, so a retry after a later step
   * fails reads it from `row`. `meta` replaces the row's meta. Throws StaleSyncError when another
   * worker already synced this version, so the syncer stops before its next Flexprice call.
   */
  checkpoint(progress: { flexpriceId: string; meta: Record<string, unknown> }): Promise<void>;
}

/** `meta` replaces the row's meta, so return all of it every time. */
export type SyncResult = { flexpriceId: string; meta: Record<string, unknown> };

export interface Syncer {
  sync(ctx: SyncContext): Promise<SyncResult>;
}

/** The entity needs another one (its parent) in Flexprice first. Retried soon, no attempt counted. */
export class ParentNotSyncedError extends Error {
  constructor(
    readonly type: SyncEntityType,
    readonly entityId: string
  ) {
    super(`The ${type} ${entityId} is not synced to Flexprice yet`);
    this.name = "ParentNotSyncedError";
  }
}

/** The entity can't be expressed in Flexprice. Permanent. */
export class UnsupportedMappingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedMappingError";
  }
}

/** Another worker already synced the claimed version. The runner stops and records nothing. */
export class StaleSyncError extends Error {
  constructor() {
    super("The sync row was already synced by another worker");
    this.name = "StaleSyncError";
  }
}

/**
 * Creates, and on a 409 adopts what one more lookup finds: an earlier create landed but its
 * response was lost, or the record appeared since the caller's own lookup. With nothing found,
 * the 409 stands.
 */
export async function createOrAdopt(
  create: () => Promise<FlexpriceId>,
  find: () => Promise<FlexpriceId | undefined>
): Promise<FlexpriceId> {
  try {
    return await create();
  } catch (error) {
    if (!(error instanceof FlexpriceRejectedError && error.status === 409)) throw error;
    const found = await find();
    if (!found) throw error;
    return found;
  }
}
