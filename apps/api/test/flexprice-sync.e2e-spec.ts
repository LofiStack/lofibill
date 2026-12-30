import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Queue } from "bullmq";
import request from "supertest";

import { PasswordHasher } from "@nestjs/authentication";
import { getQueueToken } from "@nestjs/bullmq";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { configureApp } from "@/configure-app.js";
import { DatabaseService } from "@/database/database.service.js";
import { AccountService } from "@/modules/account/account.service.js";
import { FlexpriceSyncProcessor } from "@/modules/flexprice/flexprice-sync.processor.js";
import {
  FLEXPRICE_QUEUE,
  FlexpriceSyncService,
} from "@/modules/flexprice-sync/flexprice-sync.service.js";

import { type Agent, cleanUpStaff, hasher, signInAs } from "./helpers/staff.js";

// Not "flexprice-sync-e2e-": the repository suite cleans up tenants with that prefix.
const PREFIX = "fp-sync-e2e-";

type Recorded = { method: string; path: string; body: unknown; apiKey: string };
type Item = { id: string; lookup_key?: string };

/** One Flexprice tenant, keyed by its API key. */
class FakeTenant {
  customers = new Map<string, Item>(); // by external_id
  features: Item[] = [];
  plans: Item[] = [];
  entitlements: { id: string; plan_id: string; feature_id: string }[] = [];
  subscriptions: Item[] = [];
}

/**
 * A stand-in for Flexprice on a loopback port: the paths and shapes in
 * docs/plan/flexprice-api-notes.md, ids from a counter. Records every request it gets.
 */
function startFakeFlexprice() {
  const requests: Recorded[] = [];
  const tenants = new Map<string, FakeTenant>();
  let counter = 0;
  const state = { failNext: 0 };
  const newId = (prefix: string) => `${prefix}_${++counter}`;

  const reply = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const handle = (req: IncomingMessage, res: ServerResponse, text: string) => {
    const url = new URL(req.url ?? "/", "http://fake");
    const path = url.pathname.replace(/^\/v1/, "");
    const body = text ? JSON.parse(text) : undefined;
    const apiKey = String(req.headers["x-api-key"] ?? "");
    requests.push({ method: req.method ?? "", path: `${path}${url.search}`, body, apiKey });

    if (state.failNext > 0) {
      state.failNext--;
      return reply(res, 503, { code: "service_unavailable", message: "try later" });
    }
    if (!apiKey) return reply(res, 401, { code: "unauthorized", message: "no key" });
    let t = tenants.get(apiKey);
    if (!t) tenants.set(apiKey, (t = new FakeTenant()));

    const route = `${req.method} ${path}`;
    let m: RegExpMatchArray | null;
    if ((m = route.match(/^GET \/customers\/external\/(.+)$/))) {
      const found = t.customers.get(decodeURIComponent(m[1] as string));
      return found ? reply(res, 200, found) : reply(res, 404, { code: "not_found" });
    }
    if (route === "POST /customers") {
      const customer = { id: newId("cust") };
      t.customers.set(body.external_id, customer);
      return reply(res, 200, customer);
    }
    if (route === "PUT /customers") {
      const found = t.customers.get(url.searchParams.get("external_customer_id") ?? "");
      return found ? reply(res, 200, found) : reply(res, 404, { code: "not_found" });
    }
    if (route === "POST /features/search") {
      return reply(res, 200, {
        items: t.features.filter((f) => f.lookup_key === body.lookup_key),
      });
    }
    if (route === "POST /features") {
      const feature = { id: newId("feat"), lookup_key: body.lookup_key };
      t.features.push(feature);
      return reply(res, 200, feature);
    }
    if (route === "GET /plans") {
      const key = url.searchParams.get("lookup_key");
      return reply(res, 200, { items: t.plans.filter((p) => p.lookup_key === key) });
    }
    if (route === "POST /plans") {
      const plan = { id: newId("plan"), lookup_key: body.lookup_key };
      t.plans.push(plan);
      return reply(res, 200, plan);
    }
    if ((m = route.match(/^PUT \/(features|plans|entitlements)\/(.+)$/))) {
      return reply(res, 200, { id: m[2] });
    }
    if (route === "POST /prices") return reply(res, 200, { id: newId("price") });
    if (route.startsWith("DELETE /prices/")) {
      return reply(res, 200, { message: "price deleted successfully" });
    }
    if ((m = route.match(/^GET \/plans\/(.+)\/entitlements$/))) {
      return reply(res, 200, { items: t.entitlements.filter((e) => e.plan_id === m?.[1]) });
    }
    if (route === "POST /entitlements") {
      if (
        t.entitlements.some((e) => e.plan_id === body.plan_id && e.feature_id === body.feature_id)
      )
        return reply(res, 409, { code: "already_exists" });
      const entitlement = { id: newId("ent"), plan_id: body.plan_id, feature_id: body.feature_id };
      t.entitlements.push(entitlement);
      return reply(res, 200, entitlement);
    }
    if ((m = route.match(/^DELETE \/entitlements\/(.+)$/))) {
      t.entitlements = t.entitlements.filter((e) => e.id !== m?.[1]);
      return reply(res, 200, { message: "deleted" });
    }
    if (route === "POST /subscriptions/search") {
      return reply(res, 200, {
        items: t.subscriptions.filter((s) => s.lookup_key === body.filters[0].value.string),
      });
    }
    // Like the real one, takes the same lookup key twice.
    if (route === "POST /subscriptions") {
      const subscription = { id: newId("sub"), lookup_key: body.lookup_key };
      t.subscriptions.push(subscription);
      return reply(res, 201, subscription);
    }
    return reply(res, 404, { code: "not_found", message: `no route ${route}` });
  };

  const server: Server = createServer((req, res) => {
    let text = "";
    req.on("data", (chunk) => (text += chunk));
    req.on("end", () => handle(req, res, text));
  });
  return { server, requests, state, tenants };
}

describe("flexprice sync end to end (e2e, needs `pnpm api docker:up` and a migrated database)", () => {
  const fake = startFakeFlexprice();
  let app: NestExpressApplication;
  let db: DatabaseService;
  let queue: Queue;
  let syncService: FlexpriceSyncService;
  let processor: FlexpriceSyncProcessor;
  let superAdmin: Agent;
  let admin: Agent;

  const cleanUp = async () => {
    const tenants = db.kysely.selectFrom("tenant").select("id").where("name", "like", `${PREFIX}%`);
    await db.kysely.deleteFrom("flexprice_sync").where("tenant_id", "in", tenants).execute();
    await db.kysely
      .deleteFrom("subscription_entitlement")
      .where("tenant_id", "in", tenants)
      .execute();
    await db.kysely.deleteFrom("subscription").where("tenant_id", "in", tenants).execute();
    await db.kysely.deleteFrom("plan_feature").where("tenant_id", "in", tenants).execute();
    await db.kysely.deleteFrom("plan").where("tenant_id", "in", tenants).execute();
    await db.kysely.deleteFrom("feature").where("tenant_id", "in", tenants).execute();
    await db.kysely.deleteFrom("account").where("tenant_id", "in", tenants).execute();
    await db.kysely.deleteFrom("tenant").where("name", "like", `${PREFIX}%`).execute();
  };

  const createTenant = async (): Promise<string> =>
    (
      await superAdmin
        .post("/v1/tenants")
        .send({ name: `${PREFIX}${randomUUID()}` })
        .expect(201)
    ).body.id;

  const connect = (tenantId: string, apiKey: string) =>
    admin.put(`/v1/tenants/${tenantId}/flexprice/api-key`).send({ api_key: apiKey }).expect(204);

  const rowsOf = (tenantId: string) =>
    db.kysely
      .selectFrom("flexprice_sync")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .orderBy("id")
      .execute();

  /** Runs the queued job of each of the tenant's pending rows through the worker's `process`. */
  const runQueued = async (tenantId: string): Promise<number> => {
    let ran = 0;
    for (const row of await rowsOf(tenantId)) {
      if (row.status !== "pending") continue;
      const job = await queue.getJob(`${row.id}-v${row.version}`);
      if (!job) continue;
      // Removed first, as BullMQ's removeOnComplete would: a kept job would make a later dispatch
      // of the same version a no-op.
      await job.remove();
      await processor.process(job);
      ran++;
    }
    return ran;
  };

  /** What the sweeper and worker do, awaited in turn: sweep, then run what it queued. */
  const drain = async (tenantId: string) => {
    for (let pass = 0; pass < 10; pass++) {
      // A high limit, so other suites' due rows can't crowd this tenant's out.
      await syncService.sweep(10_000);
      if ((await runQueued(tenantId)) === 0) return;
    }
    throw new Error("the sync did not settle in 10 passes");
  };

  const sentWith = (apiKey: string) => fake.requests.filter((r) => r.apiKey === apiKey);

  beforeAll(async () => {
    await new Promise<void>((resolve) => fake.server.listen(0, "127.0.0.1", resolve));
    const { port } = fake.server.address() as AddressInfo;
    // Read when AppModule is imported, hence the dynamic import below.
    vi.stubEnv("FLEXPRICE_SYNC_ENABLED", "true");
    vi.stubEnv("FLEXPRICE_API_URL", `http://127.0.0.1:${port}/v1`);
    // A Redis database of its own: the suites run in parallel, and `obliterate` fails when another
    // suite obliterates the same queue.
    vi.stubEnv("REDIS_URL", `${process.env.REDIS_URL}/1`);
    // No live worker and no sweeper schedule: the tests drive both, so each step is awaited and
    // nothing here syncs rows that other suites (running in parallel) own.
    vi.spyOn(FlexpriceSyncProcessor.prototype, "onApplicationBootstrap").mockImplementation(
      () => {}
    );
    vi.spyOn(FlexpriceSyncService.prototype, "onApplicationBootstrap").mockResolvedValue();

    const { AppModule } = await import("@/app.module.js");
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(hasher)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);
    queue = app.get<Queue>(getQueueToken(FLEXPRICE_QUEUE));
    syncService = app.get(FlexpriceSyncService);
    processor = app.get(FlexpriceSyncProcessor);
    await queue.obliterate({ force: true });
    await cleanUpStaff(db);
    await cleanUp();
    superAdmin = (await signInAs(app, "SuperAdmin")).agent;
    admin = (await signInAs(app, "Admin")).agent;
  });

  afterAll(async () => {
    await queue?.obliterate({ force: true });
    await cleanUpStaff(db);
    await cleanUp();
    await app.close();
    await new Promise((resolve) => fake.server.close(resolve));
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("a feature, a plan with an entitlement and an account created through the API all reach Flexprice once the tenant key is connected", async () => {
    const apiKey = `fp_${randomUUID()}`;
    const tenantId = await createTenant();
    const feature = (
      await admin
        .post(`/v1/tenants/${tenantId}/features`)
        .send({ key: "sso", name: "SSO", type: "flag" })
        .expect(201)
    ).body;
    const plan = (
      await admin
        .post(`/v1/tenants/${tenantId}/plans`)
        .send({
          code: "pro-monthly",
          name: "Pro",
          currency: "usd",
          amount: 2900,
          billing_interval: "month",
          features: [{ feature_id: feature.id }],
        })
        .expect(201)
    ).body;
    // Staff can't write accounts (the SDK will); this is the same service call its route will make.
    const account = await app
      .get(AccountService)
      .create(tenantId, { name: "Acme", email: `${randomUUID()}@example.com`, currency: "USD" });

    await connect(tenantId, apiKey);
    await drain(tenantId);

    const rows = await rowsOf(tenantId);
    expect(rows.map((r) => [r.entity_type, r.status])).toEqual([
      ["feature", "synced"],
      ["plan", "synced"],
      ["account", "synced"],
    ]);
    const sent = sentWith(apiKey);
    const created = (path: string) => sent.filter((r) => r.method === "POST" && r.path === path);
    expect(created("/features")).toEqual([
      expect.objectContaining({
        body: expect.objectContaining({ lookup_key: "sso", type: "boolean" }),
      }),
    ]);
    const flexpricePlanId = rows[1]?.flexprice_id;
    expect(created("/plans")).toEqual([
      expect.objectContaining({ body: expect.objectContaining({ lookup_key: plan.code }) }),
    ]);
    expect(created("/prices")).toEqual([
      expect.objectContaining({
        body: expect.objectContaining({
          entity_id: flexpricePlanId,
          amount: "29.00",
          currency: "usd",
        }),
      }),
    ]);
    expect(created("/entitlements")).toEqual([
      expect.objectContaining({
        body: expect.objectContaining({
          plan_id: flexpricePlanId,
          feature_id: rows[0]?.flexprice_id,
          feature_type: "boolean",
        }),
      }),
    ]);
    expect(created("/customers")).toEqual([
      expect.objectContaining({ body: expect.objectContaining({ external_id: account.id }) }),
    ]);
    // The pasted key authenticates every call, and is never stored in the clear on the rows.
    expect(fake.requests.every((r) => r.apiKey !== "")).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(apiKey);
  });

  it("a tenant without a key makes zero Flexprice requests and its rows drain after the key is saved", async () => {
    const apiKey = `fp_${randomUUID()}`;
    const tenantId = await createTenant();
    await admin
      .post(`/v1/tenants/${tenantId}/features`)
      .send({ key: "seats", name: "Seats", type: "capacity", unit: "seat" })
      .expect(201);
    const before = fake.requests.length;

    // The job queued by the create runs while the tenant has no key, as the worker would run it.
    expect(await runQueued(tenantId)).toBe(1);
    await drain(tenantId);
    expect(fake.requests.length).toBe(before);
    const [deferred] = await rowsOf(tenantId);
    expect(deferred).toMatchObject({ status: "pending", attempts: 0, last_error: null });

    await connect(tenantId, apiKey);
    await drain(tenantId);
    const [row] = await rowsOf(tenantId);
    expect(row?.status).toBe("synced");
    expect(
      sentWith(apiKey).filter((r) => r.method === "POST" && r.path === "/features")
    ).toHaveLength(1);
  });

  it("a 503 from Flexprice retries and then succeeds", async () => {
    const apiKey = `fp_${randomUUID()}`;
    const tenantId = await createTenant();
    await connect(tenantId, apiKey);
    await admin
      .post(`/v1/tenants/${tenantId}/features`)
      .send({ key: "sso", name: "SSO", type: "flag" })
      .expect(201);

    fake.state.failNext = 1;
    await drain(tenantId);
    const [failed] = await rowsOf(tenantId);
    expect(failed).toMatchObject({ status: "pending", attempts: 1 });
    expect(failed?.last_error).toContain("503");
    expect(failed?.next_attempt_at.getTime()).toBeGreaterThan(Date.now());

    // Skip the backoff instead of waiting it out.
    await db.kysely
      .updateTable("flexprice_sync")
      .set({ next_attempt_at: new Date(Date.now() - 1000) })
      .where("id", "=", failed?.id as string)
      .execute();
    await drain(tenantId);
    const [row] = await rowsOf(tenantId);
    expect(row).toMatchObject({ status: "synced", last_error: null });
    expect(
      sentWith(apiKey).filter((r) => r.method === "POST" && r.path === "/features")
    ).toHaveLength(1);
  });

  it("a plan amount edit after sync results in one create-price and one delete-price call", async () => {
    const apiKey = `fp_${randomUUID()}`;
    const tenantId = await createTenant();
    await connect(tenantId, apiKey);
    const plan = (
      await admin
        .post(`/v1/tenants/${tenantId}/plans`)
        .send({
          code: "basic",
          name: "Basic",
          currency: "usd",
          amount: 900,
          billing_interval: "month",
        })
        .expect(201)
    ).body;
    await drain(tenantId);
    const [first] = await rowsOf(tenantId);
    const oldPriceId = (first?.meta as { priceId?: string } | undefined)?.priceId;
    expect(oldPriceId).toBeDefined();

    const before = sentWith(apiKey).length;
    await admin
      .patch(`/v1/tenants/${tenantId}/plans/${plan.id}`)
      .send({ amount: 1900 })
      .expect(200);
    await drain(tenantId);

    const after = sentWith(apiKey).slice(before);
    const creates = after.filter((r) => r.method === "POST" && r.path === "/prices");
    const deletes = after.filter((r) => r.method === "DELETE" && r.path.startsWith("/prices/"));
    expect(creates).toHaveLength(1);
    expect(creates[0]?.body).toMatchObject({ amount: "19.00" });
    expect(deletes.map((r) => r.path)).toEqual([`/prices/${oldPriceId}`]);
    const [row] = await rowsOf(tenantId);
    expect(row?.status).toBe("synced");
    expect(row?.meta).toMatchObject({ stalePriceIds: [] });
    expect((row?.meta as { priceId?: string } | undefined)?.priceId).not.toBe(oldPriceId);
  });

  it("a flushed queue is recovered by the sweeper", async () => {
    const apiKey = `fp_${randomUUID()}`;
    const tenantId = await createTenant();
    await connect(tenantId, apiKey);
    await admin
      .post(`/v1/tenants/${tenantId}/features`)
      .send({ key: "sso", name: "SSO", type: "flag" })
      .expect(201);
    const [pending] = await rowsOf(tenantId);
    expect(await queue.getJob(`${pending?.id}-v${pending?.version}`)).toBeDefined();

    await queue.obliterate({ force: true });
    expect(await queue.getJob(`${pending?.id}-v${pending?.version}`)).toBeUndefined();

    await drain(tenantId);
    const [row] = await rowsOf(tenantId);
    expect(row?.status).toBe("synced");
    expect(
      sentWith(apiKey).filter((r) => r.method === "POST" && r.path === "/features")
    ).toHaveLength(1);
  });

  it("a subscription reaches Flexprice once, and a lost id adopts it instead of creating another", async () => {
    const flexpriceKey = `fp_${randomUUID()}`;
    const { id: tenantId, api_key: apiKey } = (
      await superAdmin
        .post("/v1/tenants")
        .send({ name: `${PREFIX}${randomUUID()}` })
        .expect(201)
    ).body;
    await connect(tenantId, flexpriceKey);
    const plan = (
      await admin
        .post(`/v1/tenants/${tenantId}/plans`)
        .send({
          code: "pro",
          name: "Pro",
          currency: "usd",
          amount: 2900,
          billing_interval: "month",
          trial_days: 14,
        })
        .expect(201)
    ).body;
    const post = (path: string) =>
      request(app.getHttpServer()).post(path).set("Authorization", `Bearer ${apiKey}`);
    const customer = (
      await post("/v1/customers")
        .send({ name: "Ada", email: `${randomUUID()}@example.com`, currency: "USD" })
        .expect(201)
    ).body;
    const subscription = (
      await post("/v1/subscriptions")
        .set("Idempotency-Key", randomUUID())
        .send({ customer_id: customer.id, plan_id: plan.id })
        .expect(201)
    ).body;
    const rowOf = async (type: string) =>
      (await rowsOf(tenantId)).find((row) => row.entity_type === type);
    const held = () => fake.tenants.get(flexpriceKey)?.subscriptions;

    await drain(tenantId);
    const [planRow, accountRow, synced] = await Promise.all(
      ["plan", "account", "subscription"].map(rowOf)
    );
    expect(synced).toMatchObject({ entity_id: subscription.id, status: "synced" });
    expect(held()).toEqual([{ id: synced?.flexprice_id, lookup_key: subscription.id }]);
    expect(
      sentWith(flexpriceKey).find((r) => r.method === "POST" && r.path === "/subscriptions")?.body
    ).toEqual({
      customer_id: accountRow?.flexprice_id,
      plan_id: planRow?.flexprice_id,
      lookup_key: subscription.id,
      currency: "usd",
      billing_period: "MONTHLY",
      billing_period_count: 1,
      billing_cycle: "anniversary",
      start_date: subscription.started_at,
      trial_period_days: 14,
      collection_method: "send_invoice",
      payment_behavior: "default_active",
      include_price_ids: [planRow?.meta.priceId],
    });

    // As after a crash between Flexprice's create and saving its id.
    await db.kysely
      .updateTable("flexprice_sync")
      .set({
        status: "pending",
        flexprice_id: null,
        synced_version: 0,
        next_attempt_at: new Date(0),
      })
      .where("id", "=", synced?.id as string)
      .execute();
    await drain(tenantId);
    expect(await rowOf("subscription")).toMatchObject({
      status: "synced",
      flexprice_id: synced?.flexprice_id,
    });
    expect(held()).toHaveLength(1);
  });

  it("a subscription that failed on its plan syncs once the plan is fixed by an edit", async () => {
    const { id: tenantId, api_key: apiKey } = (
      await superAdmin
        .post("/v1/tenants")
        .send({ name: `${PREFIX}${randomUUID()}` })
        .expect(201)
    ).body;
    await connect(tenantId, `fp_${randomUUID()}`);
    const feature = (
      await admin
        .post(`/v1/tenants/${tenantId}/features`)
        .send({ key: "calls", name: "Calls", type: "quota", unit: "call" })
        .expect(201)
    ).body;
    // Flexprice can't reset a daily quota on a monthly plan, so the plan's sync fails.
    const terms = { is_enabled: true, limit_value: 10, enforcement: "hard" };
    const plan = (
      await admin
        .post(`/v1/tenants/${tenantId}/plans`)
        .send({
          code: "pro",
          name: "Pro",
          currency: "usd",
          amount: 2900,
          billing_interval: "month",
          features: [{ feature_id: feature.id, ...terms, reset_period: "day" }],
        })
        .expect(201)
    ).body;
    const post = (path: string) =>
      request(app.getHttpServer()).post(path).set("Authorization", `Bearer ${apiKey}`);
    const customer = (
      await post("/v1/customers")
        .send({ name: "Ada", email: `${randomUUID()}@example.com`, currency: "USD" })
        .expect(201)
    ).body;
    const rowOf = async (type: string) =>
      (await rowsOf(tenantId)).find((row) => row.entity_type === type);

    await drain(tenantId);
    expect(await rowOf("plan")).toMatchObject({
      status: "failed",
      last_error: expect.stringContaining("unsupported reset period"),
    });
    await post("/v1/subscriptions")
      .set("Idempotency-Key", randomUUID())
      .send({ customer_id: customer.id, plan_id: plan.id })
      .expect(201);
    await drain(tenantId);
    expect(await rowOf("subscription")).toMatchObject({
      status: "failed",
      last_error: `parent plan ${plan.id} failed`,
    });

    await admin
      .put(`/v1/tenants/${tenantId}/plans/${plan.id}/features/${feature.id}`)
      .send({ ...terms, reset_period: "month" })
      .expect(200);
    await drain(tenantId);
    expect(await rowOf("plan")).toMatchObject({ status: "synced" });
    expect(await rowOf("subscription")).toMatchObject({ status: "synced", last_error: null });
  });
});
