import { randomUUID } from "node:crypto";

import { PasswordHasher } from "@nestjs/authentication";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { AppModule } from "@/app.module.js";
import { configureApp } from "@/configure-app.js";
import { DatabaseService } from "@/database/database.service.js";

import { type Agent, cleanUpStaff, hasher, signInAs } from "./helpers/staff.js";

// Every tenant this suite creates is named with this prefix, so leftovers from a crashed run are cleaned up.
const PREFIX = "plans-e2e-";

describe("plans and features (e2e, needs `pnpm api docker:up` and a migrated database)", () => {
  let app: NestExpressApplication;
  let db: DatabaseService;
  let admin: Agent;
  let viewer: Agent;

  const cleanUp = async () => {
    const tenants = db.kysely.selectFrom("tenant").select("id").where("name", "like", `${PREFIX}%`);
    await db.kysely.deleteFrom("flexprice_sync").where("tenant_id", "in", tenants).execute();
    await db.kysely.deleteFrom("plan_feature").where("tenant_id", "in", tenants).execute();
    await db.kysely.deleteFrom("plan").where("tenant_id", "in", tenants).execute();
    await db.kysely.deleteFrom("feature").where("tenant_id", "in", tenants).execute();
    await db.kysely.deleteFrom("tenant").where("name", "like", `${PREFIX}%`).execute();
  };

  /** Tenants are created by their own route; here a row is all the catalog needs. */
  const createTenant = async () =>
    (
      await db.kysely
        .insertInto("tenant")
        .values({
          name: `${PREFIX}${randomUUID()}`,
          api_key_hash: randomUUID(),
        })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;

  const createFeature = async (tenantId: string, body: Record<string, unknown>) =>
    (await admin.post(`/v1/tenants/${tenantId}/features`).send(body).expect(201)).body;

  /** A tenant with an `api_calls` quota, a `seats` capacity and an `sso` flag. */
  const catalog = async () => {
    const tenantId = await createTenant();
    const apiCalls = await createFeature(tenantId, {
      key: "api_calls",
      name: "API calls",
      type: "quota",
      unit: "request",
    });
    const seats = await createFeature(tenantId, {
      key: "seats",
      name: "Seats",
      type: "capacity",
      unit: "seat",
    });
    const sso = await createFeature(tenantId, { key: "sso", name: "SSO", type: "flag" });
    return { tenantId, apiCalls, seats, sso };
  };

  const planBody = (overrides: Record<string, unknown> = {}) => ({
    code: "pro-monthly",
    name: "Pro",
    currency: "usd",
    amount: 2900,
    billing_interval: "month",
    ...overrides,
  });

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
    await cleanUp();
    admin = (await signInAs(app, "Admin")).agent;
    viewer = (await signInAs(app, "Viewer")).agent;
  });

  afterAll(async () => {
    await cleanUpStaff(db);
    await cleanUp();
    await app.close();
  });

  it("lets an Admin build a catalog and a plan with entitlements, then edit them", async () => {
    const { tenantId, apiCalls, seats, sso } = await catalog();

    const created = await admin
      .post(`/v1/tenants/${tenantId}/plans`)
      .send(
        planBody({
          trial_days: 14,
          features: [
            {
              feature_id: apiCalls.id,
              limit_value: 100_000,
              reset_period: "month",
              enforcement: "hard",
            },
            { feature_id: seats.id, limit_value: 5, enforcement: "soft" },
            { feature_id: sso.id },
          ],
        })
      )
      .expect(201);

    const plan = created.body;
    expect(created.headers.location).toBe(`/v1/tenants/${tenantId}/plans/${plan.id}`);
    expect(plan).toMatchObject({
      code: "pro-monthly",
      currency: "USD",
      amount: 2900,
      interval_count: 1,
      trial_days: 14,
      status: "Active",
      archived_at: null,
    });
    // Ordered by key, and limit_value is a number, not the string pg gives for a bigint.
    expect(plan.features).toEqual([
      expect.objectContaining({
        key: "api_calls",
        type: "quota",
        limit_value: 100_000,
        reset_period: "month",
        enforcement: "hard",
        is_enabled: true,
      }),
      expect.objectContaining({
        key: "seats",
        type: "capacity",
        limit_value: 5,
        reset_period: "none",
      }),
      expect.objectContaining({ key: "sso", type: "flag", limit_value: null, enforcement: null }),
    ]);

    // Edit the plan and one entitlement, then drop another.
    await admin
      .patch(`/v1/tenants/${tenantId}/plans/${plan.id}`)
      .send({ amount: 3900 })
      .expect(200);
    const upserted = await admin
      .put(`/v1/tenants/${tenantId}/plans/${plan.id}/features/${apiCalls.id}`)
      .send({ limit_value: null, reset_period: "billing_cycle", enforcement: "soft" })
      .expect(200);
    expect(upserted.body).toMatchObject({
      key: "api_calls",
      limit_value: null,
      enforcement: "soft",
    });
    await admin.delete(`/v1/tenants/${tenantId}/plans/${plan.id}/features/${seats.id}`).expect(204);
    // Removing it again is a no-op.
    await admin.delete(`/v1/tenants/${tenantId}/plans/${plan.id}/features/${seats.id}`).expect(204);

    const read = await viewer.get(`/v1/tenants/${tenantId}/plans/${plan.id}`).expect(200);
    expect(read.body.amount).toBe(3900);
    expect(read.body.features.map((f: { key: string }) => f.key)).toEqual(["api_calls", "sso"]);
    expect(read.body.features[0]).toMatchObject({
      limit_value: null,
      reset_period: "billing_cycle",
    });
  });

  it("gives a Viewer 200 on reads and 403 on every write", async () => {
    const { tenantId, apiCalls } = await catalog();
    const plan = (await admin.post(`/v1/tenants/${tenantId}/plans`).send(planBody()).expect(201))
      .body;

    await viewer.get(`/v1/tenants/${tenantId}/plans`).expect(200);
    await viewer.get(`/v1/tenants/${tenantId}/plans/${plan.id}`).expect(200);
    await viewer.get(`/v1/tenants/${tenantId}/features`).expect(200);
    await viewer.get(`/v1/tenants/${tenantId}/features/${apiCalls.id}`).expect(200);

    await viewer
      .post(`/v1/tenants/${tenantId}/plans`)
      .send(planBody({ code: "x" }))
      .expect(403);
    await viewer.patch(`/v1/tenants/${tenantId}/plans/${plan.id}`).send({ amount: 1 }).expect(403);
    await viewer.post(`/v1/tenants/${tenantId}/plans/${plan.id}/archive`).expect(403);
    await viewer
      .put(`/v1/tenants/${tenantId}/plans/${plan.id}/features/${apiCalls.id}`)
      .send({ limit_value: 1, reset_period: "day", enforcement: "hard" })
      .expect(403);
    await viewer
      .delete(`/v1/tenants/${tenantId}/plans/${plan.id}/features/${apiCalls.id}`)
      .expect(403);
    await viewer
      .post(`/v1/tenants/${tenantId}/features`)
      .send({ key: "x", name: "x", type: "flag" })
      .expect(403);
    await viewer
      .patch(`/v1/tenants/${tenantId}/features/${apiCalls.id}`)
      .send({ name: "x" })
      .expect(403);
    await viewer.post(`/v1/tenants/${tenantId}/features/${apiCalls.id}/archive`).expect(403);
  });

  describe("entitlement terms must fit the feature's type", () => {
    it.each([
      ["a flag with a limit", "sso", { limit_value: 10 }],
      ["a flag with an enforcement", "sso", { enforcement: "hard" }],
      ["a quota that never resets", "apiCalls", { limit_value: 10, enforcement: "hard" }],
      ["a quota without an enforcement", "apiCalls", { limit_value: 10, reset_period: "month" }],
      [
        "a capacity that resets",
        "seats",
        { limit_value: 5, reset_period: "month", enforcement: "hard" },
      ],
    ] as const)("400s for %s, on PUT and on create", async (_name, which, terms) => {
      const features = await catalog();
      const feature = features[which];
      const plan = (
        await admin.post(`/v1/tenants/${features.tenantId}/plans`).send(planBody()).expect(201)
      ).body;

      await admin
        .put(`/v1/tenants/${features.tenantId}/plans/${plan.id}/features/${feature.id}`)
        .send(terms)
        .expect(400);
      await admin
        .post(`/v1/tenants/${features.tenantId}/plans`)
        .send(planBody({ code: "other", features: [{ feature_id: feature.id, ...terms }] }))
        .expect(400);
    });

    it("saves nothing when one entitlement of a new plan is invalid", async () => {
      const { tenantId, apiCalls, sso } = await catalog();

      await admin
        .post(`/v1/tenants/${tenantId}/plans`)
        .send(
          planBody({
            features: [
              { feature_id: sso.id },
              { feature_id: apiCalls.id, limit_value: 1, enforcement: "hard" },
            ],
          })
        )
        .expect(400);

      const plans = await admin.get(`/v1/tenants/${tenantId}/plans`).expect(200);
      expect(plans.body.data).toEqual([]);
    });
  });

  describe("archiving", () => {
    it("stops an archived feature from being added, while plans that have it keep it", async () => {
      const { tenantId, apiCalls, sso } = await catalog();
      const plan = (
        await admin
          .post(`/v1/tenants/${tenantId}/plans`)
          .send(planBody({ features: [{ feature_id: sso.id }] }))
          .expect(201)
      ).body;

      await admin.post(`/v1/tenants/${tenantId}/features/${sso.id}/archive`).expect(200);
      const archived = await admin
        .post(`/v1/tenants/${tenantId}/features/${apiCalls.id}/archive`)
        .expect(200);
      expect(archived.body).toMatchObject({ status: "Archived", archived_at: expect.any(String) });

      await admin
        .put(`/v1/tenants/${tenantId}/plans/${plan.id}/features/${apiCalls.id}`)
        .send({ limit_value: 1, reset_period: "day", enforcement: "hard" })
        .expect(409);
      await admin
        .post(`/v1/tenants/${tenantId}/plans`)
        .send(planBody({ code: "other", features: [{ feature_id: sso.id }] }))
        .expect(409);

      const read = await admin.get(`/v1/tenants/${tenantId}/plans/${plan.id}`).expect(200);
      expect(read.body.features).toEqual([expect.objectContaining({ key: "sso" })]);
    });

    it("freezes an archived plan until it is unarchived, idempotently", async () => {
      const { tenantId, sso } = await catalog();
      const plan = (await admin.post(`/v1/tenants/${tenantId}/plans`).send(planBody()).expect(201))
        .body;

      await admin.post(`/v1/tenants/${tenantId}/plans/${plan.id}/archive`).expect(200);
      const again = await admin
        .post(`/v1/tenants/${tenantId}/plans/${plan.id}/archive`)
        .expect(200);
      expect(again.body.status).toBe("Archived");

      await admin.patch(`/v1/tenants/${tenantId}/plans/${plan.id}`).send({ amount: 1 }).expect(409);
      await admin
        .put(`/v1/tenants/${tenantId}/plans/${plan.id}/features/${sso.id}`)
        .send({})
        .expect(409);

      await admin.post(`/v1/tenants/${tenantId}/plans/${plan.id}/unarchive`).expect(200);
      await admin.patch(`/v1/tenants/${tenantId}/plans/${plan.id}`).send({ amount: 1 }).expect(200);
    });

    it("hides archived rows from the default lists", async () => {
      const { tenantId, apiCalls } = await catalog();
      const plan = (await admin.post(`/v1/tenants/${tenantId}/plans`).send(planBody()).expect(201))
        .body;
      await admin.post(`/v1/tenants/${tenantId}/plans/${plan.id}/archive`).expect(200);
      await admin.post(`/v1/tenants/${tenantId}/features/${apiCalls.id}/archive`).expect(200);

      const plans = await admin.get(`/v1/tenants/${tenantId}/plans`).expect(200);
      expect(plans.body.data).toEqual([]);
      const archivedPlans = await admin
        .get(`/v1/tenants/${tenantId}/plans?status=Archived`)
        .expect(200);
      expect(archivedPlans.body.data.map((p: { id: string }) => p.id)).toEqual([plan.id]);

      const features = await admin.get(`/v1/tenants/${tenantId}/features`).expect(200);
      expect(features.body.data.map((f: { key: string }) => f.key)).toEqual(["seats", "sso"]);
    });
  });

  describe("tenant scoping", () => {
    it("404s for an unknown tenant on every kind of route", async () => {
      const unknown = randomUUID();

      await admin.get(`/v1/tenants/${unknown}/plans`).expect(404);
      await admin.get(`/v1/tenants/${unknown}/features`).expect(404);
      await admin.post(`/v1/tenants/${unknown}/plans`).send(planBody()).expect(404);
      await admin
        .post(`/v1/tenants/${unknown}/features`)
        .send({ key: "sso", name: "SSO", type: "flag" })
        .expect(404);
      await admin.get(`/v1/tenants/${unknown}/plans/${randomUUID()}`).expect(404);
    });

    it("404s for another tenant's plan or feature", async () => {
      const mine = await catalog();
      const theirs = await catalog();
      const theirPlan = (
        await admin.post(`/v1/tenants/${theirs.tenantId}/plans`).send(planBody()).expect(201)
      ).body;
      const myPlan = (
        await admin.post(`/v1/tenants/${mine.tenantId}/plans`).send(planBody()).expect(201)
      ).body;

      await admin.get(`/v1/tenants/${mine.tenantId}/plans/${theirPlan.id}`).expect(404);
      await admin
        .patch(`/v1/tenants/${mine.tenantId}/plans/${theirPlan.id}`)
        .send({ amount: 1 })
        .expect(404);
      await admin.get(`/v1/tenants/${mine.tenantId}/features/${theirs.sso.id}`).expect(404);
      // My plan can't be given their feature, by PUT or on create.
      await admin
        .put(`/v1/tenants/${mine.tenantId}/plans/${myPlan.id}/features/${theirs.sso.id}`)
        .send({})
        .expect(404);
      await admin
        .post(`/v1/tenants/${mine.tenantId}/plans`)
        .send(planBody({ code: "other", features: [{ feature_id: theirs.sso.id }] }))
        .expect(400);
    });
  });

  describe("validation and conflicts", () => {
    it("409s for a duplicate plan code or feature key in the same tenant only", async () => {
      const { tenantId } = await catalog();
      const other = await createTenant();
      await admin.post(`/v1/tenants/${tenantId}/plans`).send(planBody()).expect(201);

      await admin.post(`/v1/tenants/${tenantId}/plans`).send(planBody()).expect(409);
      await admin
        .post(`/v1/tenants/${tenantId}/features`)
        .send({ key: "sso", name: "SSO", type: "flag" })
        .expect(409);
      await admin.post(`/v1/tenants/${other}/plans`).send(planBody()).expect(201);
    });

    it.each([
      ["an unknown currency", { currency: "ABC" }],
      ["an amount over the integer maximum", { amount: 2_147_483_648 }],
      ["an unknown field", { status: "Archived" }],
    ])("400s for a plan with %s", async (_name, overrides) => {
      const { tenantId } = await catalog();
      await admin.post(`/v1/tenants/${tenantId}/plans`).send(planBody(overrides)).expect(400);
    });

    it("400s when trying to change a plan's code or currency, or a feature's key or type", async () => {
      const { tenantId, sso } = await catalog();
      const plan = (await admin.post(`/v1/tenants/${tenantId}/plans`).send(planBody()).expect(201))
        .body;

      await admin
        .patch(`/v1/tenants/${tenantId}/plans/${plan.id}`)
        .send({ code: "new" })
        .expect(400);
      await admin
        .patch(`/v1/tenants/${tenantId}/plans/${plan.id}`)
        .send({ currency: "EUR" })
        .expect(400);
      await admin
        .patch(`/v1/tenants/${tenantId}/features/${sso.id}`)
        .send({ key: "new" })
        .expect(400);
      await admin
        .patch(`/v1/tenants/${tenantId}/features/${sso.id}`)
        .send({ type: "quota" })
        .expect(400);
      await admin
        .patch(`/v1/tenants/${tenantId}/features/${sso.id}`)
        .send({ unit: "seat" })
        .expect(400);
    });
  });

  it("pages through plans with next_cursor and filters them", async () => {
    const { tenantId } = await catalog();
    const ids: string[] = [];
    for (const [code, interval] of [
      ["a", "month"],
      ["b", "year"],
      ["c", "month"],
    ] as const) {
      const res = await admin
        .post(`/v1/tenants/${tenantId}/plans`)
        .send(planBody({ code, billing_interval: interval }))
        .expect(201);
      ids.push(res.body.id);
    }

    const first = await admin.get(`/v1/tenants/${tenantId}/plans?limit=2`).expect(200);
    expect(first.body.data.map((p: { id: string }) => p.id)).toEqual(ids.slice(0, 2));
    expect(first.body.next_cursor).toBe(ids[1]);
    expect(first.body.data[0]).not.toHaveProperty("features");

    const second = await admin
      .get(`/v1/tenants/${tenantId}/plans?limit=2&cursor=${first.body.next_cursor}`)
      .expect(200);
    expect(second.body.data.map((p: { id: string }) => p.id)).toEqual([ids[2]]);
    expect(second.body.next_cursor).toBeNull();

    const yearly = await admin
      .get(`/v1/tenants/${tenantId}/plans?billing_interval=year`)
      .expect(200);
    expect(yearly.body.data.map((p: { code: string }) => p.code)).toEqual(["b"]);
    const euro = await admin.get(`/v1/tenants/${tenantId}/plans?currency=eur`).expect(200);
    expect(euro.body.data).toEqual([]);
  });
});
