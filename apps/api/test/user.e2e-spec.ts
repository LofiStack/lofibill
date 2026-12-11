import { randomUUID } from "node:crypto";
import type request from "supertest";

import { PasswordHasher } from "@nestjs/authentication";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { AppModule } from "@/app.module.js";
import { configureApp } from "@/configure-app.js";
import { DatabaseService } from "@/database/database.service.js";

import { type Agent, cleanUpStaff, signInAs } from "./helpers/staff.js";

// Every email this suite creates uses this domain, so leftovers from a crashed run are cleaned up.
const DOMAIN = "users-e2e.example.com";
const email = () => `${randomUUID()}@${DOMAIN}`;
const body = (overrides: Record<string, unknown> = {}) => ({
  name: "Ada Lovelace",
  email: email(),
  password: "Tr0ub4dor&3x",
  ...overrides,
});

describe("users (e2e, needs `pnpm api docker:up`)", () => {
  let app: NestExpressApplication;
  let db: DatabaseService;
  let superAdmin: Agent;
  const hasher = new PasswordHasher({ logN: 10 });

  const cleanUp = () =>
    db.kysely.deleteFrom("user").where("email", "like", `%@${DOMAIN}`).execute();
  const create = async (overrides: Record<string, unknown> = {}) =>
    (await superAdmin.post("/v1/users").send(body(overrides)).expect(201)).body;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(hasher)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);
    await cleanUpStaff(db);
    superAdmin = (await signInAs(app, "SuperAdmin")).agent;
    await cleanUp();
  });

  afterAll(async () => {
    await cleanUpStaff(db);
    await cleanUp();
    await app.close();
  });

  describe("POST /users", () => {
    it("creates a user: 201, Location header, defaults, no password in the body", async () => {
      const res = await superAdmin
        .post("/v1/users")
        .send(body({ email: `  Ada@${DOMAIN.toUpperCase()} ` }))
        .expect(201);

      expect(res.body).toMatchObject({
        name: "Ada Lovelace",
        email: `ada@${DOMAIN}`,
        role: "Viewer",
        status: "Active",
        email_verified: false,
      });
      expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(res.body.created_at).toMatch(/Z$/);
      expect(res.body).not.toHaveProperty("password");
      expect(res.headers.location).toBe(`/v1/users/${res.body.id}`);
    });

    it("stores a scrypt hash, not the password", async () => {
      const { id } = await create({ password: "Vault-Key-7482!" });

      const stored = await db.kysely
        .selectFrom("user")
        .select("password")
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      expect(stored.password).toMatch(/^\$scrypt\$/);
      expect(stored.password).not.toContain("Vault");
      expect(await hasher.verify("Vault-Key-7482!", stored.password)).toBe(true);
    });

    it("accepts an explicit role, status and email_verified", async () => {
      const user = await create({ role: "Admin", status: "Suspended", email_verified: true });
      expect(user).toMatchObject({ role: "Admin", status: "Suspended", email_verified: true });
    });

    it("answers 409 for a duplicate email, even in a different case", async () => {
      const taken = email();
      await create({ email: taken });
      await superAdmin
        .post("/v1/users")
        .send(body({ email: taken }))
        .expect(409);
      await superAdmin
        .post("/v1/users")
        .send(body({ email: taken.toUpperCase() }))
        .expect(409);
    });

    it.each([
      ["a missing password", { password: undefined }],
      ["a short password", { password: "short" }],
      ["a common password", { password: "Password1!" }],
      ["an invalid email", { email: "nope" }],
      ["an unknown role", { role: "Owner" }],
      ["a client-chosen id", { id: randomUUID() }],
    ])("answers 400 for %s", async (_label, override) => {
      await superAdmin.post("/v1/users").send(body(override)).expect(400);
    });
  });

  describe("GET /users/:id", () => {
    it("returns the user", async () => {
      const created = await create();
      const res = await superAdmin.get(`/v1/users/${created.id}`).expect(200);
      expect(res.body).toEqual(created);
    });

    it("answers 404 for an unknown id and 400 for a malformed one", async () => {
      await superAdmin.get(`/v1/users/${randomUUID()}`).expect(404);
      await superAdmin.get("/v1/users/not-a-uuid").expect(400);
    });
  });

  describe("GET /users", () => {
    it("pages through the results oldest first with a cursor", async () => {
      // Suspended isolates this test from users other suites create (they are all Active), and
      // clearing our own first removes the Suspended users earlier tests in this file made.
      await cleanUp();
      const [a, b, c] = [
        await create({ status: "Suspended" }),
        await create({ status: "Suspended" }),
        await create({ status: "Suspended" }),
      ];

      // Other suites may create Suspended users too (the auth suite does), so walk every page and
      // check ours come out in creation order, with no page larger than the limit.
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const res: request.Response = await superAdmin
          .get(`/v1/users?status=Suspended&limit=2${cursor ? `&cursor=${cursor}` : ""}`)
          .expect(200);
        expect(res.body.data.length).toBeLessThanOrEqual(2);
        seen.push(...res.body.data.map((u: { id: string }) => u.id));
        cursor = res.body.next_cursor;
      } while (cursor);

      expect(seen.filter((id) => [a.id, b.id, c.id].includes(id))).toEqual([a.id, b.id, c.id]);
      expect(seen).toEqual([...seen].sort());
    });

    it("filters by role", async () => {
      const admin = await create({ role: "Admin", status: "Suspended" });
      const res = await superAdmin.get("/v1/users?role=Admin&status=Suspended").expect(200);
      expect(res.body.data.map((u: { id: string }) => u.id)).toContain(admin.id);
      expect(res.body.data.every((u: { role: string }) => u.role === "Admin")).toBe(true);
    });

    it("never returns a password and enforces the page size limit", async () => {
      const res = await superAdmin.get("/v1/users?limit=100").expect(200);
      expect(JSON.stringify(res.body)).not.toContain("password");
      await superAdmin.get("/v1/users?limit=101").expect(400);
      await superAdmin.get("/v1/users?cursor=abc").expect(400);
      await superAdmin.get("/v1/users?sort=name").expect(400);
    });
  });

  describe("PATCH /users/:id", () => {
    it("updates only the sent fields and bumps updated_at", async () => {
      const created = await create();
      await new Promise((resolve) => setTimeout(resolve, 20));

      const res = await superAdmin
        .patch(`/v1/users/${created.id}`)
        .send({ name: "Renamed", role: "Admin" })
        .expect(200);

      expect(res.body).toMatchObject({ name: "Renamed", role: "Admin", email: created.email });
      expect(res.body.created_at).toBe(created.created_at);
      expect(Date.parse(res.body.updated_at)).toBeGreaterThan(Date.parse(created.updated_at));
    });

    it("rehashes a new password", async () => {
      const created = await create();
      await superAdmin
        .patch(`/v1/users/${created.id}`)
        .send({ password: "Brand-New-Pass9#" })
        .expect(200);

      const stored = await db.kysely
        .selectFrom("user")
        .select("password")
        .where("id", "=", created.id)
        .executeTakeFirstOrThrow();
      expect(await hasher.verify("Brand-New-Pass9#", stored.password)).toBe(true);
    });

    it("lowercases a new email and answers 409 when it is taken", async () => {
      const other = await create();
      const created = await create();

      const ok = await superAdmin
        .patch(`/v1/users/${created.id}`)
        .send({ email: `NEW-${randomUUID()}@${DOMAIN}` })
        .expect(200);
      expect(ok.body.email).toBe(ok.body.email.toLowerCase());

      await superAdmin.patch(`/v1/users/${created.id}`).send({ email: other.email }).expect(409);
    });

    it("answers 400 for an empty body or unknown field, and 404 for an unknown id", async () => {
      const created = await create();
      await superAdmin.patch(`/v1/users/${created.id}`).send({}).expect(400);
      await superAdmin
        .patch(`/v1/users/${created.id}`)
        .send({ updated_at: "2026-01-01T00:00:00Z" })
        .expect(400);
      await superAdmin.patch(`/v1/users/${randomUUID()}`).send({ name: "x" }).expect(404);
    });
  });

  describe("DELETE /users/:id", () => {
    it("deletes the user: 204, then 404", async () => {
      const created = await create();
      const res = await superAdmin.delete(`/v1/users/${created.id}`).expect(204);
      expect(res.body).toEqual({});
      await superAdmin.get(`/v1/users/${created.id}`).expect(404);
      await superAdmin.delete(`/v1/users/${created.id}`).expect(404);
    });

    it("answers 400 for a malformed id", async () => {
      await superAdmin.delete("/v1/users/not-a-uuid").expect(400);
    });
  });
});
