import type { Kysely } from "kysely";

import { Injectable } from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import type { Database } from "@/database/database.types.js";
import type { TenantInsert, TenantPublic, TenantUpdate } from "@/database/types/tenant.table.js";

// Every query selects these columns explicitly, never `selectAll`, so a tenant's
// credentials can't reach a response or a log by accident.
const PUBLIC_COLUMNS = ["id", "name", "created_at", "updated_at"] as const;

export interface TenantFilter {
  limit: number;
  cursor?: string;
}

@Injectable()
export class TenantRepository {
  constructor(private readonly databaseService: DatabaseService) {}

  insert(
    tenant: TenantInsert,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<TenantPublic> {
    return executor
      .insertInto("tenant")
      .values(tenant)
      .returning(PUBLIC_COLUMNS)
      .executeTakeFirstOrThrow();
  }

  /** Undefined when there is no such tenant. */
  update(id: string, changes: Pick<TenantUpdate, "name">): Promise<TenantPublic | undefined> {
    return this.databaseService.kysely
      .updateTable("tenant")
      .set(changes)
      .where("id", "=", id)
      .returning(PUBLIC_COLUMNS)
      .executeTakeFirst();
  }

  /**
   * Replaces the given key hashes in one statement, so a rotation either swaps all of them or none.
   * Undefined when there is no such tenant.
   */
  updateApiKeyHashes(
    id: string,
    hashes: Pick<TenantUpdate, "api_key_hash" | "sandbox_api_key_hash">
  ): Promise<TenantPublic | undefined> {
    return this.databaseService.kysely
      .updateTable("tenant")
      .set(hashes)
      .where("id", "=", id)
      .returning(PUBLIC_COLUMNS)
      .executeTakeFirst();
  }

  /** Stores ciphertext only. False when there is no such tenant. */
  async setFlexpriceKey(id: string, encrypted: string): Promise<boolean> {
    const result = await this.databaseService.kysely
      .updateTable("tenant")
      .set({ flexprice_api_key_encrypted: encrypted })
      .where("id", "=", id)
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  /** Stores ciphertext only when the tenant has no key yet. False when it has one (or no tenant). */
  async setFlexpriceKeyIfAbsent(id: string, encrypted: string): Promise<boolean> {
    const result = await this.databaseService.kysely
      .updateTable("tenant")
      .set({ flexprice_api_key_encrypted: encrypted })
      .where("id", "=", id)
      .where("flexprice_api_key_encrypted", "is", null)
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  /** The stored ciphertext, or undefined when there is no tenant or no key. */
  async findFlexpriceKey(id: string): Promise<string | undefined> {
    const row = await this.databaseService.kysely
      .selectFrom("tenant")
      .select("flexprice_api_key_encrypted")
      .where("id", "=", id)
      .executeTakeFirst();
    return row?.flexprice_api_key_encrypted ?? undefined;
  }

  findById(id: string): Promise<TenantPublic | undefined> {
    return this.databaseService.kysely
      .selectFrom("tenant")
      .select(PUBLIC_COLUMNS)
      .where("id", "=", id)
      .executeTakeFirst();
  }

  /** Matches the live key's hash only, never the sandbox one. */
  async findIdByApiKeyHash(hash: string): Promise<string | undefined> {
    const row = await this.databaseService.kysely
      .selectFrom("tenant")
      .select("id")
      .where("api_key_hash", "=", hash)
      .executeTakeFirst();
    return row?.id;
  }

  /** Ordered by id: UUIDv7 ids sort by creation time, so this is a stable oldest-first order. */
  list({ limit, cursor }: TenantFilter): Promise<TenantPublic[]> {
    let query = this.databaseService.kysely
      .selectFrom("tenant")
      .select(PUBLIC_COLUMNS)
      .orderBy("id")
      .limit(limit);
    if (cursor) query = query.where("id", ">", cursor);
    return query.execute();
  }
}
