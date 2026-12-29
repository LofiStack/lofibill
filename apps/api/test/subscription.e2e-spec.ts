import { randomUUID } from "node:crypto";
import request from "supertest";

import { PasswordHasher } from "@nestjs/authentication";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { AppModule } from "@/app.module.js";
import { configureApp } from "@/configure-app.js";
import { DatabaseService } from "@/database/database.service.js";
import { AccountService } from "@/modules/account/account.service.js";

import { type Agent, cleanUpStaff, hasher, signInAs } from "./helpers/staff.js";
import { cleanUpTenants, createTenantWithKey } from "./helpers/tenant.js";

const KEY_REUSED = "Idempotency-Key was already used for a different request";

describe("subscriptions by API key (e2e, needs `pnpm api docker:up` and a migrated database)", () => {
  let app: NestExpressApplication;
  let db: DatabaseService;
  let server: ReturnType<NestExpressApplication["getHttpServer"]>;
  let admin: Agent;
  let own: Awaited<ReturnType<typeof createTenantWithKey>>;
  let other: Awaited<ReturnType<typeof createTenantWithKey>>;
  let featureId: string;

  const createPlan = async (tenantId: string, overrides: object = {}) =>
    (
      await admin
        .post(`/v1/tenants/${tenantId}/plans`)
        .send({
          code: `plan-${randomUUID()}`,
          name: "Pro",
          currency: "USD",
          amount: 2900,
          billing_interval: "month",
          features: [],
          ...overrides,
        })
        .expect(201)
    ).body.id as string;

  const createCustomer = async (apiKey: string) =>
    (
      await request(server)
        .post("/v1/customers")
        .set("Authorization", `Bearer ${apiKey}`)
        .send({ name: "Ada", email: `${randomUUID()}@example.com`, currency: "USD" })
        .expect(201)
    ).body.id as string;

  const subscribe = (customerId: string, planId: string, key: string = randomUUID()) =>
    request(server)
      .post("/v1/subscriptions")
      .set("Authorization", `Bearer ${own.apiKey}`)
      .set("Idempotency-Key", key)
      .send({ customer_id: customerId, plan_id: planId });

  const rowsOf = (customerId: string) =>
    db.kysely.selectFrom("subscription").selectAll().where("account_id", "=", customerId).execute();

  const entitlementsOf = (subscriptionId: string) =>
    db.kysely
      .selectFrom("subscription_entitlement")
      .select([
        "tenant_id",
        "feature_id",
        "is_enabled",
        "limit_value",
        "reset_period",
        "enforcement",
      ])
      .where("subscription_id", "=", subscriptionId)
      .execute();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(hasher)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    // Listening once: supertest would otherwise start and stop the server around each of the
    // concurrent requests below.
    await app.listen(0, "127.0.0.1");
    server = app.getHttpServer();
    db = app.get(DatabaseService);
    await cleanUpStaff(db);
    await cleanUpTenants(db);
    admin = (await signInAs(app, "Admin")).agent;
    own = await createTenantWithKey(app, "subscription");
    other = await createTenantWithKey(app, "subscription-other");
    featureId = (
      await admin
        .post(`/v1/tenants/${own.tenantId}/features`)
        .send({ key: "api_calls", name: "API calls", type: "quota", unit: "request" })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    await cleanUpTenants(db);
    await cleanUpStaff(db);
    await app.close();
  });

  it("copies the plan's terms, which later edits to the plan don't change", async () => {
    const terms = {
      is_enabled: true,
      limit_value: 100_000,
      reset_period: "month",
      enforcement: "hard",
    };
    const planId = await createPlan(own.tenantId, {
      trial_days: 14,
      features: [{ feature_id: featureId, ...terms }],
    });
    const customerId = await createCustomer(own.apiKey);

    const res = await subscribe(customerId, planId).expect(201);

    expect(res.headers.location).toBe(`/v1/subscriptions/${res.body.id}`);
    expect(res.body).toEqual({
      id: expect.any(String),
      customer_id: customerId,
      plan_id: planId,
      status: "Trialing",
      currency: "USD",
      amount: 2900,
      billing_interval: "month",
      interval_count: 1,
      started_at: expect.any(String),
      trial_ends_at: expect.any(String),
      canceled_at: null,
      created_at: expect.any(String),
    });
    expect(Date.parse(res.body.trial_ends_at) - Date.parse(res.body.started_at)).toBe(
      14 * 24 * 60 * 60 * 1000
    );
    const before = await rowsOf(customerId);
    expect(before).toMatchObject([{ id: res.body.id, tenant_id: own.tenantId, amount: 2900 }]);

    const plan = `/v1/tenants/${own.tenantId}/plans/${planId}`;
    await admin.patch(plan).send({ amount: 9900 }).expect(200);
    await admin
      .put(`${plan}/features/${featureId}`)
      .send({ ...terms, limit_value: 5 })
      .expect(200);

    expect(await rowsOf(customerId)).toEqual(before);
    expect(await entitlementsOf(res.body.id)).toEqual([
      { tenant_id: own.tenantId, feature_id: featureId, ...terms },
    ]);
  });

  it("returns the original for the same key and body, also once the plan is archived", async () => {
    const planId = await createPlan(own.tenantId);
    const customerId = await createCustomer(own.apiKey);
    const key = randomUUID();
    const first = await subscribe(customerId, planId, key).expect(201);
    expect(first.body).toMatchObject({ status: "Active", trial_ends_at: null });

    const again = await subscribe(customerId, planId, key).expect(201);
    expect(again.body).toEqual(first.body);
    const upperCase = await subscribe(customerId.toUpperCase(), planId.toUpperCase(), key);
    expect(upperCase.body).toEqual(first.body);

    await admin.post(`/v1/tenants/${own.tenantId}/plans/${planId}/archive`).expect(200);
    const afterArchive = await subscribe(customerId, planId, key).expect(201);
    expect(afterArchive.body).toEqual(first.body);
    expect(await rowsOf(customerId)).toHaveLength(1);
  });

  it("answers 409 for the same key with another plan", async () => {
    const customerId = await createCustomer(own.apiKey);
    const key = randomUUID();
    await subscribe(customerId, await createPlan(own.tenantId), key).expect(201);

    const res = await subscribe(customerId, await createPlan(own.tenantId), key).expect(409);
    expect(res.body.message).toBe(KEY_REUSED);
  });

  it("lets one of two concurrent requests with different keys win", async () => {
    const planId = await createPlan(own.tenantId);
    const customerId = await createCustomer(own.apiKey);

    const results = await Promise.all([
      subscribe(customerId, planId),
      subscribe(customerId, planId),
    ]);

    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    expect(results.find((res) => res.status === 409)?.body.message).toBe(
      "The customer already has a subscription"
    );
    expect(await rowsOf(customerId)).toHaveLength(1);
  });

  it("gives two concurrent requests with the same key the same subscription", async () => {
    const planId = await createPlan(own.tenantId);
    const customerId = await createCustomer(own.apiKey);
    const key = randomUUID();

    const results = await Promise.all([
      subscribe(customerId, planId, key),
      subscribe(customerId, planId, key),
    ]);

    expect(results.map((res) => res.status)).toEqual([201, 201]);
    expect(results[0].body.id).toBe(results[1].body.id);
    expect(await rowsOf(customerId)).toHaveLength(1);
  });

  it("lets one of two customers win when their concurrent requests share a key", async () => {
    const planId = await createPlan(own.tenantId);
    const customers = [await createCustomer(own.apiKey), await createCustomer(own.apiKey)];
    const key = randomUUID();

    const results = await Promise.all(customers.map((id) => subscribe(id, planId, key)));

    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    expect(results.find((res) => res.status === 409)?.body.message).toBe(KEY_REUSED);
  });

  it("answers 409 for a closed customer", async () => {
    const customerId = await createCustomer(own.apiKey);
    // No route closes a customer yet.
    await app.get(AccountService).close(own.tenantId, customerId);

    const res = await subscribe(customerId, await createPlan(own.tenantId)).expect(409);
    expect(res.body.message).toBe("The customer is closed");
    expect(await rowsOf(customerId)).toEqual([]);
  });

  it("answers 409 when the plan and the customer have different currencies", async () => {
    const customerId = await createCustomer(own.apiKey);

    const planId = await createPlan(own.tenantId, { currency: "EUR" });
    const res = await subscribe(customerId, planId).expect(409);
    expect(res.body.message).toBe("The plan is in EUR but the customer is in USD");
    expect(await rowsOf(customerId)).toEqual([]);
  });

  it("answers 409 for a first subscription to an archived plan", async () => {
    const customerId = await createCustomer(own.apiKey);
    const planId = await createPlan(own.tenantId);
    await admin.post(`/v1/tenants/${own.tenantId}/plans/${planId}/archive`).expect(200);

    const res = await subscribe(customerId, planId).expect(409);
    expect(res.body.message).toBe("The plan is archived");
    expect(await rowsOf(customerId)).toEqual([]);
  });

  it("answers 404 for another tenant's customer or plan", async () => {
    const customerId = await createCustomer(own.apiKey);
    const planId = await createPlan(own.tenantId);

    const foreignCustomer = await subscribe(await createCustomer(other.apiKey), planId).expect(404);
    expect(foreignCustomer.body.message).toBe("Customer not found");
    const foreignPlan = await subscribe(customerId, await createPlan(other.tenantId)).expect(404);
    expect(foreignPlan.body.message).toBe("Plan not found");
  });

  it("answers 400 without a valid Idempotency-Key", async () => {
    const customerId = await createCustomer(own.apiKey);
    const planId = await createPlan(own.tenantId);
    const message = "Idempotency-Key header is required (1 to 255 characters)";

    const missing = await request(server)
      .post("/v1/subscriptions")
      .set("Authorization", `Bearer ${own.apiKey}`)
      .send({ customer_id: customerId, plan_id: planId })
      .expect(400);
    expect(missing.body.message).toBe(message);
    const tooLong = await subscribe(customerId, planId, "a".repeat(256)).expect(400);
    expect(tooLong.body.message).toBe(message);
    expect(await rowsOf(customerId)).toEqual([]);
  });

  it("answers 401 without an API key", async () => {
    await request(server).post("/v1/subscriptions").send({}).expect(401);
  });
});
