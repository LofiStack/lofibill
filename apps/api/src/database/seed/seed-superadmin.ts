import type { Kysely } from "kysely";

import { DEFAULT_SEED_SUPERADMIN, type Env } from "@/config/env.schema.js";
import type { Database } from "@/database/database.types.js";

export interface SuperAdminSeed {
  name: string;
  email: string;
  passwordHash: string;
}

/**
 * Creates the SuperAdmin unless one already exists. It never touches an existing SuperAdmin, so
 * re-running the seed doesn't reset a password that was changed after the first run.
 */
export async function seedSuperAdmin(
  db: Kysely<Database>,
  { name, email, passwordHash }: SuperAdminSeed
): Promise<"created" | "exists"> {
  const existing = await db
    .selectFrom("user")
    .select("id")
    .where("role", "=", "SuperAdmin")
    .limit(1)
    .executeTakeFirst();
  if (existing) return "exists";

  await db
    .insertInto("user")
    .values({ name, email, password: passwordHash, role: "SuperAdmin", email_verified: true })
    .execute();
  return "created";
}

/** The seed's defaults are public in this repo, so they must never create an account in production. */
export function assertSeedCredentialsAreSafe(
  env: Pick<Env, "NODE_ENV" | "SEED_SUPERADMIN_PASSWORD">
): void {
  if (
    env.NODE_ENV === "production" &&
    env.SEED_SUPERADMIN_PASSWORD === DEFAULT_SEED_SUPERADMIN.password
  ) {
    throw new Error(
      "Refusing to seed in production with the default password: set SEED_SUPERADMIN_PASSWORD"
    );
  }
}
