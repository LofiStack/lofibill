import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { PasswordHasher } from "@nestjs/authentication";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { createLofibillClient, LofibillApiError } from "@lofibill/sdk";

import { AppModule } from "@/app.module.js";
import { configureApp } from "@/configure-app.js";
import { DatabaseService } from "@/database/database.service.js";

import { cleanUpStaff, hasher, signInAs } from "./helpers/staff.js";
import { cleanUpTenants, createTenantWithKey } from "./helpers/tenant.js";

describe("@lofibill/sdk over HTTP (e2e, needs `pnpm api docker:up` and a migrated database)", () => {
  let app: NestExpressApplication;
  let db: DatabaseService;
  let baseUrl: string;
  let apiKey: string;
  let planId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(hasher)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.listen(0, "127.0.0.1");
    baseUrl = await app.getUrl();
    db = app.get(DatabaseService);
    await cleanUpStaff(db);
    await cleanUpTenants(db);
    const tenant = await createTenantWithKey(app, "client");
    apiKey = tenant.apiKey;
    const { agent } = await signInAs(app, "Admin");
    planId = (
      await agent
        .post(`/v1/tenants/${tenant.tenantId}/plans`)
        .send({
          code: `plan-${randomUUID()}`,
          name: "Pro",
          currency: "USD",
          amount: 2900,
          billing_interval: "month",
          features: [],
        })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    await cleanUpTenants(db);
    await cleanUpStaff(db);
    await app.close();
  });

  it("lists plans, creates and finds a customer, and subscribes it once", async () => {
    const client = createLofibillClient({ apiKey, baseUrl });

    const plans = await client.plans.list({ limit: 100 });
    expect(plans.data.map((plan) => plan.id)).toEqual([planId]);

    const email = `${randomUUID()}@example.com`;
    const customer = await client.customers.create({ name: "Ada", email, currency: "usd" });
    const found = await client.customers.list({ email });
    expect(found.data).toEqual([customer]);

    const input = { customer_id: customer.id, plan_id: planId };
    const idempotencyKey = randomUUID();
    const subscription = await client.subscriptions.create(input, { idempotencyKey });
    expect(subscription).toMatchObject({ ...input, status: "Active", amount: 2900 });

    const repeated = await client.subscriptions.create(input, { idempotencyKey });
    expect(repeated.id).toBe(subscription.id);
  });

  it("throws LofibillApiError 401 for a wrong key", async () => {
    const client = createLofibillClient({ apiKey: "lb_wrong", baseUrl });

    const error = await client.plans.list().catch((e) => e);

    expect(error).toBeInstanceOf(LofibillApiError);
    expect(error).toMatchObject({ status: 401 });
  });

  it("times out on a server that sends headers and then stalls", async () => {
    const stalled = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.flushHeaders();
    });
    await new Promise<void>((resolve) => stalled.listen(0, "127.0.0.1", resolve));
    const { port } = stalled.address() as AddressInfo;
    const client = createLofibillClient({
      apiKey,
      baseUrl: `http://127.0.0.1:${port}`,
      timeoutMs: 200,
    });

    try {
      await expect(client.plans.list()).rejects.toMatchObject({ name: "TimeoutError" });
    } finally {
      stalled.closeAllConnections();
      stalled.close();
    }
  });
});
