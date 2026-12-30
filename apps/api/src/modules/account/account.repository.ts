import type { Kysely } from "kysely";

import { Injectable } from "@nestjs/common";

import { DatabaseService } from "@/database/database.service.js";
import type { Database } from "@/database/database.types.js";
import type { Account, AccountInsert, AccountUpdate } from "@/database/types/account.table.js";

export interface AccountFilter {
  tenantId: string;
  limit: number;
  cursor?: string;
  email?: string;
}

/** Every query is scoped by `tenant_id`, so one tenant can never reach another's accounts. */
@Injectable()
export class AccountRepository {
  constructor(private readonly databaseService: DatabaseService) {}

  insert(
    account: AccountInsert,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<Account> {
    return executor.insertInto("account").values(account).returningAll().executeTakeFirstOrThrow();
  }

  /** Returns undefined when the account doesn't exist in this tenant. */
  update(
    tenantId: string,
    id: string,
    changes: AccountUpdate,
    executor: Kysely<Database> = this.databaseService.kysely
  ): Promise<Account | undefined> {
    return executor
      .updateTable("account")
      .set(changes)
      .where("tenant_id", "=", tenantId)
      .where("id", "=", id)
      .returningAll()
      .executeTakeFirst();
  }

  /** Locks the row, so a concurrent update or close waits for this transaction. */
  findByIdForUpdate(
    tenantId: string,
    id: string,
    executor: Kysely<Database>
  ): Promise<Account | undefined> {
    return executor
      .selectFrom("account")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();
  }

  findById(tenantId: string, id: string): Promise<Account | undefined> {
    return this.databaseService.kysely
      .selectFrom("account")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .where("id", "=", id)
      .executeTakeFirst();
  }

  /** Ordered by id: UUIDv7 ids sort by creation time, so this is a stable oldest-first order. */
  list({ tenantId, limit, cursor, email }: AccountFilter): Promise<Account[]> {
    let query = this.databaseService.kysely
      .selectFrom("account")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .orderBy("id")
      .limit(limit);
    if (cursor) query = query.where("id", ">", cursor);
    if (email) query = query.where("email", "=", email);
    return query.execute();
  }
}
