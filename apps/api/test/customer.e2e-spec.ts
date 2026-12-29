import request from "supertest";

import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { AppModule } from "@/app.module.js";
import { configureApp } from "@/configure-app.js";
import { DatabaseService } from "@/database/database.service.js";

import { cleanUpTenants, createTenantWithKey } from "./helpers/tenant.js";

describe("customers by API key (e2e, needs `pnpm api docker:up` and a migrated database)", () => {
  let app: NestExpressApplication;
  let db: DatabaseService;
  let server: ReturnType<NestExpressApplication["getHttpServer"]>;
  let own: Awaited<ReturnType<typeof createTenantWithKey>>;
  let other: Awaited<ReturnType<typeof createTenantWithKey>>;

  const body = { name: "Ada", email: "ada@example.com", currency: "usd" };

  const createCustomer = (apiKey: string, input: object = body) =>
    request(server).post("/v1/customers").set("Authorization", `Bearer ${apiKey}`).send(input);

  const listCustomers = (apiKey: string, query: object = {}) =>
    request(server).get("/v1/customers").set("Authorization", `Bearer ${apiKey}`).query(query);

  const ids = (res: { body: { data: { id: string }[] } }) => res.body.data.map(({ id }) => id);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    server = app.getHttpServer();
    db = app.get(DatabaseService);
    await cleanUpTenants(db);
    own = await createTenantWithKey(app, "customer");
    other = await createTenantWithKey(app, "customer-other");
  });

  afterAll(async () => {
    await cleanUpTenants(db);
    await app.close();
  });

  let adaId: string;

  it("creates a customer for the key's tenant", async () => {
    const res = await createCustomer(own.apiKey).expect(201);
    adaId = res.body.id;

    expect(res.headers.location).toBe(`/v1/customers/${adaId}`);
    expect(res.body).toEqual({
      id: expect.any(String),
      name: "Ada",
      email: "ada@example.com",
      currency: "USD",
      country: null,
      time_zone: null,
      closed_at: null,
      created_at: expect.any(String),
      updated_at: expect.any(String),
    });
    const account = await db.kysely
      .selectFrom("account")
      .select("tenant_id")
      .where("id", "=", adaId)
      .executeTakeFirstOrThrow();
    expect(account.tenant_id).toBe(own.tenantId);
    const sync = await db.kysely
      .selectFrom("flexprice_sync")
      .select("tenant_id")
      .where("entity_type", "=", "account")
      .where("entity_id", "=", adaId)
      .executeTakeFirstOrThrow();
    expect(sync.tenant_id).toBe(own.tenantId);
  });

  it("answers 409 for the same email, which can then be looked up", async () => {
    const res = await createCustomer(own.apiKey).expect(409);
    expect(res.body.message).toBe("A customer with this email already exists");

    const found = await listCustomers(own.apiKey, { email: "ADA@Example.com" }).expect(200);
    expect(ids(found)).toEqual([adaId]);
    expect(found.body.data[0]).not.toHaveProperty("tenant_id");
  });

  it("keeps each tenant's customers to itself", async () => {
    const theirs = (await createCustomer(other.apiKey).expect(201)).body.id as string;

    for (const query of [{}, { email: body.email }]) {
      expect(ids(await listCustomers(own.apiKey, query).expect(200))).toEqual([adaId]);
      expect(ids(await listCustomers(other.apiKey, query).expect(200))).toEqual([theirs]);
    }
  });

  it("pages with next_cursor", async () => {
    const bob = (
      await createCustomer(own.apiKey, { ...body, email: "bob@example.com" }).expect(201)
    ).body.id as string;

    const first = await listCustomers(own.apiKey, { limit: 1 }).expect(200);
    expect(ids(first)).toEqual([adaId]);
    expect(first.body.next_cursor).toBe(adaId);

    const second = await listCustomers(own.apiKey, { limit: 1, cursor: adaId }).expect(200);
    expect(ids(second)).toEqual([bob]);
    expect(second.body.next_cursor).toBeNull();
  });

  it("answers 400 for a tenant_id in the body or an unknown query key", async () => {
    await createCustomer(own.apiKey, {
      ...body,
      email: "eve@example.com",
      tenant_id: other.tenantId,
    }).expect(400);
    await listCustomers(own.apiKey, { tenant_id: other.tenantId }).expect(400);
  });

  it("answers 401 without an API key", async () => {
    await request(server).get("/v1/customers").expect(401);
    await request(server).post("/v1/customers").send(body).expect(401);
  });
});
