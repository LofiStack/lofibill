import type { Kysely } from "kysely";

import { Injectable } from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import type { Database } from "@/database/database.types.js";
import type {
  Feature,
  FeatureInsert,
  FeatureStatus,
  FeatureType,
  FeatureUpdate,
} from "@/database/types/feature.table.js";

export interface FeatureFilter {
  tenantId: string;
  limit: number;
  cursor?: string;
  status: FeatureStatus;
  type?: FeatureType;
}

/** Every query is scoped by `tenant_id`, so one tenant can never reach another's features. */
@Injectable()
export class FeatureRepository {
  constructor(private readonly databaseService: DatabaseService) {}

  insert(
    feature: FeatureInsert,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<Feature> {
    return executor.insertInto("feature").values(feature).returningAll().executeTakeFirstOrThrow();
  }

  /** Returns undefined when the feature doesn't exist in this tenant. */
  update(
    tenantId: string,
    id: string,
    changes: FeatureUpdate,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<Feature | undefined> {
    return executor
      .updateTable("feature")
      .set(changes)
      .where("tenant_id", "=", tenantId)
      .where("id", "=", id)
      .returningAll()
      .executeTakeFirst();
  }

  findById(
    tenantId: string,
    id: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<Feature | undefined> {
    return executor
      .selectFrom("feature")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("id", "=", id)
      .executeTakeFirst();
  }

  /**
   * Locks the rows with a share lock: they can still be read, but archiving one waits until the
   * transaction that is granting it commits, so a feature can't be archived halfway through.
   */
  findByIdsForShare(
    tenantId: string,
    ids: string[],
    executor: Kysely<Database>
  ): Promise<Feature[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return executor
      .selectFrom("feature")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("id", "in", ids)
      .forShare()
      .execute();
  }

  /** Ordered by id: UUIDv7 ids sort by creation time, so this is a stable oldest-first order. */
  list({ tenantId, limit, cursor, status, type }: FeatureFilter): Promise<Feature[]> {
    let query = this.databaseService.kysely
      .selectFrom("feature")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("status", "=", status)
      .orderBy("id")
      .limit(limit);
    if (type) query = query.where("type", "=", type);
    if (cursor) query = query.where("id", ">", cursor);
    return query.execute();
  }
}
