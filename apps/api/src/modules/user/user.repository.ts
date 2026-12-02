import type { Kysely } from "kysely";

import { Injectable } from "@nestjs/common";

import { DatabaseService } from "../../database/database.service.js";
import type { Database } from "../../database/database.types.js";
import type { UserInsert, UserPublic, UserUpdate } from "../../database/types/user.table.js";

// Every query selects these columns explicitly, never `selectAll`, so the password hash can't
// reach a response or a log by accident.
const PUBLIC_COLUMNS = [
  "id",
  "name",
  "email",
  "role",
  "email_verified",
  "status",
  "created_at",
  "updated_at",
] as const;

export interface UserFilter {
  limit: number;
  cursor?: string;
  role?: UserPublic["role"];
  status?: UserPublic["status"];
}

@Injectable()
export class UserRepository {
  constructor(private readonly db: DatabaseService) {}

  insert(user: UserInsert, executor: Kysely<Database> = this.db.kysely): Promise<UserPublic> {
    return executor
      .insertInto("user")
      .values(user)
      .returning(PUBLIC_COLUMNS)
      .executeTakeFirstOrThrow();
  }

  findById(id: string): Promise<UserPublic | undefined> {
    return this.db.kysely
      .selectFrom("user")
      .select(PUBLIC_COLUMNS)
      .where("id", "=", id)
      .executeTakeFirst();
  }

  /** Ordered by id: UUIDv7 ids sort by creation time, so this is a stable oldest-first order. */
  list({ limit, cursor, role, status }: UserFilter): Promise<UserPublic[]> {
    let query = this.db.kysely.selectFrom("user").select(PUBLIC_COLUMNS).orderBy("id").limit(limit);
    if (cursor) query = query.where("id", ">", cursor);
    if (role) query = query.where("role", "=", role);
    if (status) query = query.where("status", "=", status);
    return query.execute();
  }

  update(id: string, changes: UserUpdate): Promise<UserPublic | undefined> {
    return this.db.kysely
      .updateTable("user")
      .set(changes)
      .where("id", "=", id)
      .returning(PUBLIC_COLUMNS)
      .executeTakeFirst();
  }

  /** True when a row was deleted. */
  async delete(id: string): Promise<boolean> {
    const result = await this.db.kysely.deleteFrom("user").where("id", "=", id).executeTakeFirst();
    return result.numDeletedRows > 0n;
  }
}
