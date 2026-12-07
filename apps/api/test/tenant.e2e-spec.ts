import { randomUUID } from "node:crypto";

import { PasswordHasher } from "@nestjs/authentication";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { AppModule } from "@/app.module.js";
import { configureApp } from "@/configure-app.js";
import { SecretCipher } from "@/crypto/secret-cipher.js";
import { DatabaseService } from "@/database/database.service.js";
import { KillBillClient } from "@/modules/kill-bill/kill-bill.client.js";
import { KillBillError } from "@/modules/kill-bill/kill-bill.error.js";

import { type Agent, cleanUpStaff, hasher, signInAs } from "./helpers/staff.js";

// Every tenant this suite creates is named with this prefix, so leftovers from a crashed run are cleaned up.
const PREFIX = "tenants-e2e-";
const name = () => `${PREFIX}${randomUUID()}`;

describe("tenants (e2e, needs `pnpm api docker:up` and a migrated database)", () => {
  let app: NestExpressApplication;
  let db: DatabaseService;
  let secretCipher: SecretCipher;
  let superAdmin: Agent;
  // Kill Bill is the edge of the system, so it is faked; Postgres is real.
  const killBillClient = { create: vi.fn() };

  const cleanUp = () =>
    db.kysely.deleteFrom("tenant").where("name", "like", `${PREFIX}%`).execute();
  const create = async (tenantName = name()) =>
    (await superAdmin.post("/tenants").send({ name: tenantName }).expect(201)).body;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(KillBillClient)
      .useValue(killBillClient)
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
    secretCipher = app.get(SecretCipher);
    await cleanUp();
  });

  beforeEach(() => {
    // Like Kill Bill, hand back a new id of its own choosing for every tenant.
    killBillClient.create.mockReset().mockImplementation(async () => randomUUID());
  });

  afterAll(async () => {
    await cleanUpStaff(db);
    await cleanUp();
    await app.close();
  });

  describe("POST /tenants", () => {
    it("creates the tenant: 201, Location, and no credentials in the body", async () => {
      const tenantName = name();

      const res = await superAdmin
        .post("/tenants")
        .send({ name: `  ${tenantName} ` })
        .expect(201);

      expect(res.body).toEqual({
        id: expect.any(String),
        name: tenantName,
        created_at: expect.any(String),
        updated_at: expect.any(String),
      });
      expect(res.headers.location).toBe(`/tenants/${res.body.id}`);
    });

    it("creates the tenant in Kill Bill with our id as external key", async () => {
      const tenant = await create();

      const row = await db.kysely
        .selectFrom("tenant")
        .selectAll()
        .where("id", "=", tenant.id)
        .executeTakeFirstOrThrow();
      expect(killBillClient.create).toHaveBeenCalledWith("/tenants", {
        body: {
          apiKey: row.api_key,
          apiSecret: secretCipher.decrypt(row.api_secret),
          externalKey: tenant.id,
        },
      });
    });

    it("saves the id Kill Bill generated, without returning it", async () => {
      const tenant = await create();

      const row = await db.kysely
        .selectFrom("tenant")
        .select("kill_bill_tenant_id")
        .where("id", "=", tenant.id)
        .executeTakeFirstOrThrow();
      expect(row.kill_bill_tenant_id).toBe(await killBillClient.create.mock.results[0]?.value);
      expect(row.kill_bill_tenant_id).not.toBe(tenant.id);
      expect(tenant).not.toHaveProperty("kill_bill_tenant_id");
    });

    it("stores the secret encrypted, so the database never holds the plain value", async () => {
      const tenant = await create();

      const row = await db.kysely
        .selectFrom("tenant")
        .select("api_secret")
        .where("id", "=", tenant.id)
        .executeTakeFirstOrThrow();
      const sentSecret = killBillClient.create.mock.calls[0]?.[1].body.apiSecret;
      expect(row.api_secret).toMatch(/^v1:/);
      expect(row.api_secret).not.toContain(sentSecret);
    });

    it("returns 409 for a duplicate name and does not call Kill Bill again", async () => {
      const tenantName = name();
      await create(tenantName);
      killBillClient.create.mockClear();

      await superAdmin.post("/tenants").send({ name: tenantName }).expect(409);

      expect(killBillClient.create).not.toHaveBeenCalled();
    });

    it("rolls the row back and returns 502 when Kill Bill fails", async () => {
      killBillClient.create.mockRejectedValue(new KillBillError(500, "boom"));
      const tenantName = name();

      await superAdmin.post("/tenants").send({ name: tenantName }).expect(502);

      const rows = await db.kysely
        .selectFrom("tenant")
        .select("id")
        .where("name", "=", tenantName)
        .execute();
      expect(rows).toEqual([]);
    });

    it.each([{}, { name: "" }, { name: "x", api_key: "mine" }])(
      "returns 400 for %j",
      async (body) => {
        await superAdmin.post("/tenants").send(body).expect(400);
        expect(killBillClient.create).not.toHaveBeenCalled();
      }
    );
  });

  describe("GET /tenants/:id", () => {
    it("returns the tenant", async () => {
      const tenant = await create();

      const res = await superAdmin.get(`/tenants/${tenant.id}`).expect(200);

      expect(res.body).toEqual(tenant);
    });

    it("returns 404 for an unknown id and 400 for a malformed one", async () => {
      await superAdmin.get(`/tenants/${randomUUID()}`).expect(404);
      await superAdmin.get("/tenants/not-a-uuid").expect(400);
    });
  });

  describe("GET /tenants", () => {
    it("pages through tenants oldest first with a cursor", async () => {
      const created = [await create(), await create(), await create()];

      const first = await superAdmin.get("/tenants?limit=100").expect(200);
      const ids: string[] = first.body.data.map((tenant: { id: string }) => tenant.id);
      // Ours are in creation order among whatever else is in the table.
      expect(ids.filter((id) => created.some((tenant) => tenant.id === id))).toEqual(
        created.map((tenant) => tenant.id)
      );

      const page = await superAdmin.get(`/tenants?limit=1&cursor=${created[0].id}`).expect(200);
      expect(page.body.data).toHaveLength(1);
      expect(page.body.data[0].id > created[0].id).toBe(true);
      expect(page.body.next_cursor).toBe(page.body.data[0].id);
    });

    it("returns 400 for an invalid limit", async () => {
      await superAdmin.get("/tenants?limit=0").expect(400);
    });

    it("never includes credentials", async () => {
      await create();

      const res = await superAdmin.get("/tenants?limit=100").expect(200);

      expect(JSON.stringify(res.body)).not.toMatch(/api_key|api_secret|lb_/);
    });
  });
});
