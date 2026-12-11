import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import request from "supertest";

import { PasswordHasher } from "@nestjs/authentication";
import type { NestExpressApplication } from "@nestjs/platform-express";

import { DatabaseService } from "@/database/database.service.js";
import type { UserRole } from "@/database/types/user.table.js";

/** Every staff user the e2e suites create uses this domain, so leftovers of a crashed run get cleaned up. */
export const STAFF_DOMAIN = "staff-e2e.example.com";
export const STAFF_PASSWORD = "Tr0ub4dor&3x";

export type Agent = ReturnType<typeof request.agent>;

export const hasher = new PasswordHasher({ logN: 10 });

// Suites run in parallel against one database, so a suite removes only the users it made itself,
// plus leftovers of a crashed run (anything on the domain older than an hour).
const created: string[] = [];

export const cleanUpStaff = async (db: DatabaseService) => {
  await db.kysely
    .deleteFrom("user")
    .where((eb) =>
      eb.or([
        eb("id", "in", created.length > 0 ? created : [randomUUID()]),
        eb.and([
          eb("email", "like", `%@${STAFF_DOMAIN}`),
          eb("created_at", "<", sql<Date>`now() - interval '1 hour'`),
        ]),
      ])
    )
    .execute();
  created.length = 0;
};

/** Creates a staff user directly in the database and returns the user plus a browser signed in as them. */
export async function signInAs(
  app: NestExpressApplication,
  role: UserRole,
  overrides: { status?: "Active" | "Suspended" } = {}
): Promise<{ agent: Agent; id: string; email: string }> {
  const db = app.get(DatabaseService);
  const email = `${randomUUID()}@${STAFF_DOMAIN}`;
  const user = await db.kysely
    .insertInto("user")
    .values({
      name: `${role} (e2e)`,
      email,
      password: await hasher.hash(STAFF_PASSWORD),
      role,
      ...overrides,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  created.push(user.id);
  const agent = request.agent(app.getHttpServer());
  await agent.post("/v1/auth/sign-in").send({ email, password: STAFF_PASSWORD }).expect(200);
  return { agent, id: user.id, email };
}
