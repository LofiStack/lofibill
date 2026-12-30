import { randomUUID } from "node:crypto";
import request from "supertest";

import { PasswordHasher } from "@nestjs/authentication";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { AppModule } from "@/app.module.js";
import { configureApp } from "@/configure-app.js";
import { DatabaseService } from "@/database/database.service.js";

import { cleanUpStaff, hasher, STAFF_DOMAIN, STAFF_PASSWORD, signInAs } from "./helpers/staff.js";

const PREFIX = "auth-e2e-";

describe("authentication and authorization (e2e, needs `pnpm api docker:up`)", () => {
  let app: NestExpressApplication;
  let db: DatabaseService;
  let server: ReturnType<NestExpressApplication["getHttpServer"]>;

  const cleanUp = async () => {
    await cleanUpStaff(db);
    await db.kysely.deleteFrom("tenant").where("name", "like", `${PREFIX}%`).execute();
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(hasher)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    server = app.getHttpServer();
    db = app.get(DatabaseService);
    await cleanUp();
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  describe("without a session", () => {
    it.each([
      ["GET", "/v1/users"],
      ["POST", "/v1/users"],
      ["GET", "/v1/tenants"],
      ["POST", "/v1/tenants"],
      ["GET", `/v1/tenants/${randomUUID()}/accounts`],
      ["GET", "/v1/auth/me"],
      ["POST", "/v1/auth/sign-out"],
      ["POST", "/v1/auth/password"],
    ])("%s %s answers 401", async (method, path) => {
      await request(server)[method.toLowerCase() as "get" | "post"](path).expect(401);
    });

    it("keeps the root route public", async () => {
      await request(server).get("/").expect(200);
    });
  });

  describe("POST /auth/sign-in", () => {
    it("signs in: 200, the user without a password, and an HttpOnly session cookie", async () => {
      const { email } = await signInAs(app, "Admin");
      const res = await request(server)
        .post("/v1/auth/sign-in")
        .send({ email: ` ${email.toUpperCase()} `, password: STAFF_PASSWORD })
        .expect(200);

      expect(res.body).toMatchObject({ email, role: "Admin", status: "Active" });
      expect(res.body).not.toHaveProperty("password");
      const cookie = [res.headers["set-cookie"]].flat().join(";");
      expect(cookie).toMatch(/sid=/);
      expect(cookie).toMatch(/HttpOnly/i);
    });

    it("answers a wrong password, an unknown email and a suspended user identically", async () => {
      const active = await signInAs(app, "Viewer");
      const suspended = await signInAs(app, "Viewer", { status: "Suspended" }).catch(() => null);
      // A suspended user can't sign in at all, so insert one without signing in.
      const attempts = [
        { email: active.email, password: "Wrong-Password-1!" },
        { email: `${randomUUID()}@${STAFF_DOMAIN}`, password: STAFF_PASSWORD },
      ];
      if (suspended === null) {
        const email = `${randomUUID()}@${STAFF_DOMAIN}`;
        await db.kysely
          .insertInto("user")
          .values({
            name: "Suspended",
            email,
            password: await hasher.hash(STAFF_PASSWORD),
            status: "Suspended",
          })
          .execute();
        attempts.push({ email, password: STAFF_PASSWORD });
      }
      const bodies = [];
      for (const attempt of attempts) {
        const res = await request(server).post("/v1/auth/sign-in").send(attempt).expect(401);
        bodies.push(res.body);
      }
      expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1);
    });

    it("answers 400 for a malformed body", async () => {
      await request(server).post("/v1/auth/sign-in").send({ email: "x@y.z" }).expect(400);
      await request(server)
        .post("/v1/auth/sign-in")
        .send({ email: "x@y.z", password: "p", role: "SuperAdmin" })
        .expect(400);
    });
  });

  describe("session", () => {
    it("GET /auth/me returns the user, and sign-out ends the session", async () => {
      const { agent, email } = await signInAs(app, "Viewer");
      expect((await agent.get("/v1/auth/me").expect(200)).body.email).toBe(email);
      await agent.post("/v1/auth/sign-out").expect(204);
      await agent.get("/v1/auth/me").expect(401);
    });

    it("ends a session at once when the user is suspended or deleted", async () => {
      const suspended = await signInAs(app, "Admin");
      await suspended.agent.get("/v1/auth/me").expect(200);
      await db.kysely
        .updateTable("user")
        .set({ status: "Suspended" })
        .where("id", "=", suspended.id)
        .execute();
      await suspended.agent.get("/v1/auth/me").expect(401);

      const deleted = await signInAs(app, "Admin");
      await db.kysely.deleteFrom("user").where("id", "=", deleted.id).execute();
      await deleted.agent.get("/v1/auth/me").expect(401);
    });

    it("takes the role from the database on every request", async () => {
      const { agent, id } = await signInAs(app, "Admin");
      await agent
        .post("/v1/tenants")
        .send({ name: `${PREFIX}${randomUUID()}` })
        .expect(201);
      await db.kysely.updateTable("user").set({ role: "Viewer" }).where("id", "=", id).execute();
      await agent
        .post("/v1/tenants")
        .send({ name: `${PREFIX}${randomUUID()}` })
        .expect(403);
    });
  });

  describe("roles", () => {
    it("Viewer can read everything and write nothing", async () => {
      const { agent } = await signInAs(app, "Viewer");
      await agent.get("/v1/users").expect(200);
      await agent.get("/v1/tenants").expect(200);
      await agent.get(`/v1/tenants/${randomUUID()}`).expect(404);
      await agent
        .post("/v1/tenants")
        .send({ name: `${PREFIX}${randomUUID()}` })
        .expect(403);
      await agent
        .post("/v1/users")
        .send({ name: "X", email: `${randomUUID()}@${STAFF_DOMAIN}`, password: STAFF_PASSWORD })
        .expect(403);
    });

    it("no staff role can write accounts: they are created through the SDK", async () => {
      const { agent } = await signInAs(app, "SuperAdmin");
      const path = `/v1/tenants/${randomUUID()}/accounts`;
      await agent.post(path).send({}).expect(404);
      await agent.patch(`${path}/${randomUUID()}`).send({}).expect(404);
      await agent.delete(`${path}/${randomUUID()}`).expect(404);
    });

    it("Admin can create tenants but not manage users", async () => {
      const { agent, id } = await signInAs(app, "Admin");
      await agent
        .post("/v1/tenants")
        .send({ name: `${PREFIX}${randomUUID()}` })
        .expect(201);
      await agent.get("/v1/users").expect(200);
      await agent.patch(`/v1/users/${id}`).send({ role: "SuperAdmin" }).expect(403);
      await agent.delete(`/v1/users/${id}`).expect(403);
    });

    it("SuperAdmin can manage users", async () => {
      const { agent } = await signInAs(app, "SuperAdmin");
      const email = `${randomUUID()}@${STAFF_DOMAIN}`;
      const res = await agent
        .post("/v1/users")
        .send({ name: "New Staff", email, password: STAFF_PASSWORD })
        .expect(201);
      await agent.delete(`/v1/users/${res.body.id}`).expect(204);
    });
  });

  describe("API keys", () => {
    it("an API key can't use staff routes", async () => {
      const { agent } = await signInAs(app, "SuperAdmin");
      const tenant = await agent
        .post("/v1/tenants")
        .send({ name: `${PREFIX}${randomUUID()}` })
        .expect(201);
      const authorization = `Bearer ${tenant.body.api_key}`;

      await request(server).get("/v1/auth/me").set("Authorization", authorization).expect(401);
      await request(server)
        .post("/v1/auth/password")
        .set("Authorization", authorization)
        .send({ current_password: STAFF_PASSWORD, new_password: "Fresh-Pass-42#" })
        .expect(401);
      await request(server)
        .post("/v1/auth/sign-out")
        .set("Authorization", authorization)
        .expect(401);
      // 403, not 401: the key is recognised, and the policy denies it.
      await request(server).get("/v1/tenants").set("Authorization", authorization).expect(403);
    });
  });

  describe("POST /auth/password", () => {
    const change = (agent: Awaited<ReturnType<typeof signInAs>>["agent"], body: object) =>
      agent.post("/v1/auth/password").send(body);

    it("rejects a wrong current password and a new password that breaks the rules", async () => {
      const { agent } = await signInAs(app, "Viewer");
      await change(agent, {
        current_password: "Nope-Nope-1!",
        new_password: "Fresh-Pass-42#",
      }).expect(400);
      await change(agent, { current_password: STAFF_PASSWORD, new_password: "weak" }).expect(400);
      await change(agent, { current_password: STAFF_PASSWORD, new_password: "Password1!" }).expect(
        400
      );
      await change(agent, {
        current_password: STAFF_PASSWORD,
        new_password: STAFF_PASSWORD,
      }).expect(400);
    });

    it("changes the password, ends the user's other sessions and keeps this one", async () => {
      const first = await signInAs(app, "Viewer");
      const other = request.agent(server);
      await other
        .post("/v1/auth/sign-in")
        .send({ email: first.email, password: STAFF_PASSWORD })
        .expect(200);
      await other.get("/v1/auth/me").expect(200);

      const next = "Fresh-Pass-42#";
      await change(first.agent, { current_password: STAFF_PASSWORD, new_password: next }).expect(
        204
      );

      await other.get("/v1/auth/me").expect(401);
      await first.agent.get("/v1/auth/me").expect(200);
      await request(server)
        .post("/v1/auth/sign-in")
        .send({ email: first.email, password: STAFF_PASSWORD })
        .expect(401);
      await request(server)
        .post("/v1/auth/sign-in")
        .send({ email: first.email, password: next })
        .expect(200);
    });
  });
});
