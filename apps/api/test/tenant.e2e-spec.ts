import { randomUUID } from "node:crypto";

import { PasswordHasher } from "@nestjs/authentication";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { AppModule } from "@/app.module.js";
import { configureApp } from "@/configure-app.js";
import { DatabaseService } from "@/database/database.service.js";
import { hashApiKey } from "@/modules/tenant/api-key.js";

import { type Agent, cleanUpStaff, hasher, signInAs } from "./helpers/staff.js";

// Every tenant this suite creates is named with this prefix, so leftovers from a crashed run are cleaned up.
const PREFIX = "tenants-e2e-";
const name = () => `${PREFIX}${randomUUID()}`;

describe("tenants (e2e, needs `pnpm api docker:up` and a migrated database)", () => {
  let app: NestExpressApplication;
  let db: DatabaseService;
  let superAdmin: Agent;

  const cleanUp = () =>
    db.kysely.deleteFrom("tenant").where("name", "like", `${PREFIX}%`).execute();
  const createWithKey = async (tenantName = name()) =>
    (await superAdmin.post("/v1/tenants").send({ name: tenantName }).expect(201)).body;
  /** The tenant as GET returns it: without the one-time key. */
  const create = async (tenantName = name()) => {
    const {
      api_key: _apiKey,
      sandbox_api_key: _sandboxApiKey,
      ...tenant
    } = await createWithKey(tenantName);
    return tenant;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      // The same cheap hasher the test users' passwords were made with.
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

  describe("POST /tenants", () => {
    it("creates the tenant: 201, Location, and the API keys in the body", async () => {
      const tenantName = name();

      const res = await superAdmin
        .post("/v1/tenants")
        .send({ name: `  ${tenantName} ` })
        .expect(201);

      expect(res.body).toEqual({
        id: expect.any(String),
        name: tenantName,
        created_at: expect.any(String),
        updated_at: expect.any(String),
        api_key: expect.stringMatching(/^lb_/),
        sandbox_api_key: expect.stringMatching(/^lb_test_/),
      });
      expect(res.headers.location).toBe(`/v1/tenants/${res.body.id}`);
    });

    it("stores only the hashes of the keys, so the database never holds the plain values", async () => {
      const { id, api_key, sandbox_api_key } = await createWithKey();

      const row = await db.kysely
        .selectFrom("tenant")
        .select(["api_key_hash", "sandbox_api_key_hash"])
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      expect(row.api_key_hash).toBe(hashApiKey(api_key));
      expect(row.sandbox_api_key_hash).toBe(hashApiKey(sandbox_api_key));
      expect(row.sandbox_api_key_hash).not.toBe(row.api_key_hash);
    });

    it("returns 409 for a duplicate name", async () => {
      const tenantName = name();
      await create(tenantName);

      await superAdmin.post("/v1/tenants").send({ name: tenantName }).expect(409);
    });

    it.each([{}, { name: "" }, { name: "x", api_key: "mine" }])(
      "returns 400 for %j",
      async (body) => {
        await superAdmin.post("/v1/tenants").send(body).expect(400);
      }
    );
  });

  describe("GET /tenants/:id", () => {
    it("returns the tenant", async () => {
      const tenant = await create();

      const res = await superAdmin.get(`/v1/tenants/${tenant.id}`).expect(200);

      expect(res.body).toEqual(tenant);
    });

    it("returns 404 for an unknown id and 400 for a malformed one", async () => {
      await superAdmin.get(`/v1/tenants/${randomUUID()}`).expect(404);
      await superAdmin.get("/v1/tenants/not-a-uuid").expect(400);
    });
  });

  describe("GET /tenants", () => {
    it("pages through tenants oldest first with a cursor", async () => {
      const created = [await create(), await create(), await create()];

      const first = await superAdmin.get("/v1/tenants?limit=100").expect(200);
      const ids: string[] = first.body.data.map((tenant: { id: string }) => tenant.id);
      // Ours are in creation order among whatever else is in the table.
      expect(ids.filter((id) => created.some((tenant) => tenant.id === id))).toEqual(
        created.map((tenant) => tenant.id)
      );

      const page = await superAdmin.get(`/v1/tenants?limit=1&cursor=${created[0].id}`).expect(200);
      expect(page.body.data).toHaveLength(1);
      expect(page.body.data[0].id > created[0].id).toBe(true);
      expect(page.body.next_cursor).toBe(page.body.data[0].id);
    });

    it("returns 400 for an invalid limit", async () => {
      await superAdmin.get("/v1/tenants?limit=0").expect(400);
    });

    it("never includes credentials", async () => {
      await create();

      const res = await superAdmin.get("/v1/tenants?limit=100").expect(200);

      expect(JSON.stringify(res.body)).not.toMatch(/api_key|lb_/);
    });
  });
});
