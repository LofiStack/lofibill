import request from "supertest";

import { PasswordHasher } from "@nestjs/authentication";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { AppModule } from "@/app.module.js";
import { configureApp } from "@/configure-app.js";
import { DatabaseService } from "@/database/database.service.js";

import { type Agent, cleanUpStaff, hasher, signInAs } from "./helpers/staff.js";
import { cleanUpTenants, createTenantWithKey } from "./helpers/tenant.js";

describe("plan catalog by API key (e2e, needs `pnpm api docker:up` and a migrated database)", () => {
  let app: NestExpressApplication;
  let db: DatabaseService;
  let server: ReturnType<NestExpressApplication["getHttpServer"]>;
  let admin: Agent;
  let own: Awaited<ReturnType<typeof createTenantWithKey>>;
  let proId: string;
  let teamId: string;
  let otherId: string;

  const createPlan = async (tenantId: string, code: string, features: object[] = []) =>
    (
      await admin
        .post(`/v1/tenants/${tenantId}/plans`)
        .send({
          code,
          name: code,
          currency: "usd",
          amount: 2900,
          billing_interval: "month",
          features,
        })
        .expect(201)
    ).body.id as string;

  const listPlans = (apiKey: string, query: object = {}) =>
    request(server).get("/v1/plans").set("Authorization", `Bearer ${apiKey}`).query(query);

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
    await cleanUpStaff(db);
    await cleanUpTenants(db);
    admin = (await signInAs(app, "Admin")).agent;

    own = await createTenantWithKey(app, "catalog");
    const other = await createTenantWithKey(app, "catalog-other");
    const sso = await admin
      .post(`/v1/tenants/${own.tenantId}/features`)
      .send({ key: "sso", name: "SSO", type: "flag" })
      .expect(201);

    proId = await createPlan(own.tenantId, "pro", [{ feature_id: sso.body.id }]);
    const retiredId = await createPlan(own.tenantId, "retired");
    await admin.post(`/v1/tenants/${own.tenantId}/plans/${retiredId}/archive`).expect(200);
    teamId = await createPlan(own.tenantId, "team");
    otherId = await createPlan(other.tenantId, "other");
  });

  afterAll(async () => {
    await cleanUpTenants(db);
    await cleanUpStaff(db);
    await app.close();
  });

  it("returns the tenant's active plans with their features, and nothing else", async () => {
    const res = await listPlans(own.apiKey).expect(200);

    expect(res.body.data.map((plan: { id: string }) => plan.id)).toEqual([proId, teamId]);
    expect(res.body.data[0]).toEqual({
      id: proId,
      code: "pro",
      name: "pro",
      description: null,
      currency: "USD",
      amount: 2900,
      billing_interval: "month",
      interval_count: 1,
      trial_days: 0,
      features: [
        {
          key: "sso",
          name: "SSO",
          type: "flag",
          is_enabled: true,
          limit_value: null,
          reset_period: "none",
          enforcement: null,
        },
      ],
    });
    expect(res.body.data[1].features).toEqual([]);
    expect(res.body.next_cursor).toBeNull();
  });

  it("pages with next_cursor", async () => {
    const first = await listPlans(own.apiKey, { limit: 1 }).expect(200);
    expect(first.body.data.map((plan: { id: string }) => plan.id)).toEqual([proId]);
    expect(first.body.next_cursor).toBe(proId);

    const second = await listPlans(own.apiKey, { limit: 1, cursor: proId }).expect(200);
    expect(second.body.data.map((plan: { id: string }) => plan.id)).toEqual([teamId]);
    expect(second.body.next_cursor).toBeNull();
  });

  it("answers 400 for an invalid query", async () => {
    await listPlans(own.apiKey, { limit: 0 }).expect(400);
    await listPlans(own.apiKey, { status: "Archived" }).expect(400);
  });

  it("answers 401 without a live API key", async () => {
    await request(server).get("/v1/plans").expect(401);
    await listPlans("lb_unknown").expect(401);
    await listPlans(own.sandboxApiKey).expect(401);
    await admin.get("/v1/plans").expect(401);
  });

  it("goes by the key, not by a staff session sent along with it", async () => {
    const res = await admin
      .get("/v1/plans")
      .set("Authorization", `Bearer ${own.apiKey}`)
      .expect(200);

    expect(res.body.data.map((plan: { id: string }) => plan.id)).toEqual([proId, teamId]);
    expect(JSON.stringify(res.body)).not.toContain(otherId);
  });
});
