import type { Kysely } from "kysely";

import { Injectable } from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import type { Database } from "@/database/database.types.js";
import type { TenantInsert, TenantPublic } from "@/database/types/tenant.table.js";

// Every query selects these columns explicitly, never `selectAll`, so a tenant's Kill Bill
// credentials can't reach a response or a log by accident.
const PUBLIC_COLUMNS = ["id", "name", "kill_bill_tenant_id", "created_at", "updated_at"] as const;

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

  /** Records the id Kill Bill gave the tenant, in the same transaction as the insert. */
  setKillBillTenantId(
    id: string,
    killBillTenantId: string,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<TenantPublic> {
    return executor
      .updateTable("tenant")
      .set({ kill_bill_tenant_id: killBillTenantId })
      .where("id", "=", id)
      .returning(PUBLIC_COLUMNS)
      .executeTakeFirstOrThrow();
  }

  /** The one read that returns a tenant's Kill Bill credentials (the secret is still encrypted). */
  findCredentials(id: string): Promise<{ api_key: string; api_secret: string } | undefined> {
    return this.databaseService.kysely
      .selectFrom("tenant")
      .select(["api_key", "api_secret"])
      .where("id", "=", id)
      .executeTakeFirst();
  }

  findById(id: string): Promise<TenantPublic | undefined> {
    return this.databaseService.kysely
      .selectFrom("tenant")
      .select(PUBLIC_COLUMNS)
      .where("id", "=", id)
      .executeTakeFirst();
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
