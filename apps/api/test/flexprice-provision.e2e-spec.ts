import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Queue } from "bullmq";

import { PasswordHasher } from "@nestjs/authentication";
import { getQueueToken } from "@nestjs/bullmq";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { configureApp } from "@/configure-app.js";
import { decryptSecret } from "@/crypto/secret-box.js";
import { DatabaseService } from "@/database/database.service.js";
import { FlexpriceSyncProcessor } from "@/modules/flexprice/flexprice-sync.processor.js";
import {
  FLEXPRICE_QUEUE,
  FlexpriceSyncService,
} from "@/modules/flexprice-sync/flexprice-sync.service.js";

import { type Agent, cleanUpStaff, hasher, signInAs } from "./helpers/staff.js";

// Not "flexprice-sync-e2e-" or "fp-sync-e2e-": other suites clean up tenants with those prefixes.
const PREFIX = "fp-prov-e2e-";
const ENCRYPTION_KEY = Buffer.from("AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=", "base64");

type Recorded = { method: string; path: string; body: unknown; apiKey: string };

/**
 * A stand-in for Flexprice's account side (signup, login, environments, API keys) and the feature
 * calls a minted key is used for, on a loopback port. Shapes from docs/plan/flexprice-api-notes.md.
 */
function startFakeFlexprice() {
  const requests: Recorded[] = [];
  const accounts = new Map<string, { password: string; tenantId: string }>(); // by email
  const mintedKeys = new Set<string>();
  const keyMeta = new Map<string, { key: string; name: string }>(); // by key id
  const features = new Map<string, { id: string; lookup_key: string }[]>(); // by api key
  let counter = 0;
  const state = { failKeyCreation: 0 };
  const reply = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const handle = (req: IncomingMessage, res: ServerResponse, text: string) => {
    const url = new URL(req.url ?? "/", "http://fake");
    const path = url.pathname.replace(/^\/v1/, "");
    const body = text ? JSON.parse(text) : undefined;
    const apiKey = String(req.headers["x-api-key"] ?? "");
    requests.push({ method: req.method ?? "", path, body, apiKey });
    const route = `${req.method} ${path}`;
    const bearer = String(req.headers.authorization ?? "").startsWith("Bearer jwt_");

    if (route === "POST /auth/signup") {
      if (accounts.has(body.email)) return reply(res, 409, { code: "already_exists" });
      const tenantId = `ften_${++counter}`;
      accounts.set(body.email, { password: body.password, tenantId });
      return reply(res, 200, { token: `jwt_${tenantId}`, user_id: "u", tenant_id: tenantId });
    }
    if (route === "POST /auth/login") {
      const account = accounts.get(body.email);
      if (!account || account.password !== body.password) {
        return reply(res, 401, { code: "unauthorized", message: "bad credentials" });
      }
      return reply(res, 200, {
        token: `jwt_${account.tenantId}`,
        user_id: "u",
        tenant_id: account.tenantId,
      });
    }
    if (route === "GET /environments") {
      if (!bearer) return reply(res, 401, { message: "no token" });
      return reply(res, 200, {
        environments: [{ id: "env_dev", name: "Sandbox", type: "development" }],
        total: 1,
      });
    }
    if (route === "POST /secrets/api/keys") {
      if (!bearer || req.headers["x-environment-id"] !== "env_dev") {
        return reply(res, 401, { message: "no token or environment" });
      }
      if (state.failKeyCreation > 0) {
        state.failKeyCreation--;
        return reply(res, 503, { message: "try later" });
      }
      const key = `sk_${randomUUID()}`;
      const id = `s_${++counter}`;
      mintedKeys.add(key);
      keyMeta.set(id, { key, name: body.name });
      return reply(res, 201, { secret: { id }, api_key: key });
    }
    if (route === "GET /secrets/api/keys" && bearer) {
      const items = [...keyMeta].map(([id, { name }]) => ({ id, name }));
      return reply(res, 200, { items, pagination: {} });
    }
    let match: RegExpMatchArray | null;
    if (bearer && (match = route.match(/^DELETE \/secrets\/api\/keys\/(.+)$/))) {
      const meta = keyMeta.get(match[1] as string);
      if (!meta) return reply(res, 404, { code: "not_found" });
      mintedKeys.delete(meta.key);
      keyMeta.delete(match[1] as string);
      res.writeHead(204);
      return res.end();
    }

    // Everything below is an API-key call.
    if (!mintedKeys.has(apiKey))
      return reply(res, 401, { code: "unauthorized", message: "bad key" });
    const list = features.get(apiKey) ?? features.set(apiKey, []).get(apiKey) ?? [];
    if (route === "POST /features/search") {
      return reply(res, 200, { items: list.filter((f) => f.lookup_key === body.lookup_key) });
    }
    if (route === "POST /features") {
      const feature = { id: `feat_${++counter}`, lookup_key: body.lookup_key };
      list.push(feature);
      return reply(res, 200, feature);
    }
    return reply(res, 404, { code: "not_found", message: `no route ${route}` });
  };

  const server: Server = createServer((req, res) => {
    let text = "";
    req.on("data", (chunk) => (text += chunk));
    req.on("end", () => handle(req, res, text));
  });
  return { server, requests, state, mintedKeys };
}

describe("flexprice tenant provisioning (e2e, needs `pnpm api docker:up` and a migrated database)", () => {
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
    await db.kysely.deleteFrom("feature").where("tenant_id", "in", tenants).execute();
    await db.kysely.deleteFrom("tenant").where("name", "like", `${PREFIX}%`).execute();
  };

  const rowsOf = (tenantId: string) =>
    db.kysely.selectFrom("flexprice_sync").selectAll().where("tenant_id", "=", tenantId).execute();

  /** Runs the queued job of each of the tenant's pending rows through the worker's `process`. */
  const runQueued = async (tenantId: string): Promise<number> => {
    let ran = 0;
    for (const row of await rowsOf(tenantId)) {
      if (row.status !== "pending") continue;
      const job = await queue.getJob(`${row.id}-v${row.version}`);
      if (!job) continue;
      await job.remove(); // as removeOnComplete would, so a later dispatch of this version runs
      await processor.process(job);
      ran++;
    }
    return ran;
  };

  /** What the sweeper and worker do, awaited in turn. */
  const drain = async (tenantId: string) => {
    for (let pass = 0; pass < 10; pass++) {
      await syncService.sweep(10_000);
      if ((await runQueued(tenantId)) === 0) return;
    }
    throw new Error("the sync did not settle in 10 passes");
  };

  const createTenant = () =>
    superAdmin.post("/v1/tenants").send({ name: `${PREFIX}${randomUUID()}` });

  beforeAll(async () => {
    await new Promise<void>((resolve) => fake.server.listen(0, "127.0.0.1", resolve));
    const { port } = fake.server.address() as AddressInfo;
    // Read when AppModule is imported, hence the dynamic import below.
    vi.stubEnv("FLEXPRICE_SYNC_ENABLED", "true");
    vi.stubEnv("FLEXPRICE_AUTO_PROVISION", "true");
    vi.stubEnv("FLEXPRICE_API_URL", `http://127.0.0.1:${port}/v1`);
    // A Redis database of its own: the suites run in parallel, and `obliterate` fails when another
    // suite obliterates the same queue.
    vi.stubEnv("REDIS_URL", `${process.env.REDIS_URL}/2`);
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

  it("creating a tenant provisions Flexprice, stores the key encrypted and syncs the tenant's features with it", async () => {
    const created = await createTenant().expect(201);
    const tenantId = created.body.id as string;
    await admin
      .post(`/v1/tenants/${tenantId}/features`)
      .send({ key: "sso", name: "SSO", type: "flag" })
      .expect(201);
    await drain(tenantId);

    const status = await admin.get(`/v1/tenants/${tenantId}/flexprice`).expect(200);
    expect(status.body).toEqual({ connected: true, counts: { pending: 0, synced: 2, failed: 0 } });
    const rows = await rowsOf(tenantId);
    const tenantRow = rows.find((r) => r.entity_type === "tenant");
    expect(tenantRow).toMatchObject({
      status: "synced",
      flexprice_id: expect.stringMatching(/^ften_/),
    });

    const stored = await db.kysely
      .selectFrom("tenant")
      .select("flexprice_api_key_encrypted")
      .where("id", "=", tenantId)
      .executeTakeFirstOrThrow();
    const minted = decryptSecret(stored.flexprice_api_key_encrypted as string, ENCRYPTION_KEY);
    expect(fake.mintedKeys.has(minted)).toBe(true);
    expect(fake.requests.some((r) => r.path === "/features" && r.apiKey === minted)).toBe(true);

    // The customer only ever sees lofibill's keys.
    expect(JSON.stringify(created.body)).not.toContain(minted);
    expect(JSON.stringify(status.body)).not.toContain(minted);
  });

  it("a failure after signup is retried by logging in, and ends with one working key", async () => {
    fake.state.failKeyCreation = 1;
    const created = await createTenant().expect(201); // Flexprice trouble never fails the create
    const tenantId = created.body.id as string;
    await runQueued(tenantId);
    const afterFailure = (await rowsOf(tenantId)).find((r) => r.entity_type === "tenant");
    expect(afterFailure).toMatchObject({ status: "pending", attempts: 1 });
    expect((await admin.get(`/v1/tenants/${tenantId}/flexprice`)).body.connected).toBe(false);

    await db.kysely
      .updateTable("flexprice_sync")
      // A second ago: Postgres decides what is due, and its clock can run behind this one.
      .set({ next_attempt_at: new Date(Date.now() - 1000) })
      .where("tenant_id", "=", tenantId)
      .execute();
    await drain(tenantId);

    expect((await admin.get(`/v1/tenants/${tenantId}/flexprice`)).body.connected).toBe(true);
    const signups = fake.requests.filter((r) => r.path === "/auth/signup");
    const email = `tenant-${tenantId}@tenants.lofibill.test`;
    expect(signups.filter((r) => (r.body as { email: string }).email === email)).toHaveLength(2);
    expect(fake.requests.some((r) => r.path === "/auth/login")).toBe(true);
  });

  it("the provision route queues a tenant made without auto-provisioning, then refuses once it is connected", async () => {
    const tenantId = (
      await db.kysely
        .insertInto("tenant")
        .values({ name: `${PREFIX}${randomUUID()}`, api_key_hash: randomUUID() })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    await admin.post(`/v1/tenants/${tenantId}/flexprice/provision`).expect(200);
    await drain(tenantId);
    expect((await admin.get(`/v1/tenants/${tenantId}/flexprice`)).body.connected).toBe(true);
    await admin.post(`/v1/tenants/${tenantId}/flexprice/provision`).expect(409);
    await admin.post(`/v1/tenants/${randomUUID()}/flexprice/provision`).expect(404);
  });

  it("rotate-key swaps in a new working key and revokes the old one, with syncing still working", async () => {
    const tenantId = (await createTenant().expect(201)).body.id as string;
    await drain(tenantId);
    const storedKey = async () =>
      decryptSecret(
        (
          await db.kysely
            .selectFrom("tenant")
            .select("flexprice_api_key_encrypted")
            .where("id", "=", tenantId)
            .executeTakeFirstOrThrow()
        ).flexprice_api_key_encrypted as string,
        ENCRYPTION_KEY
      );
    const oldKey = await storedKey();

    await admin.post(`/v1/tenants/${tenantId}/flexprice/rotate-key`).expect(204);

    const newKey = await storedKey();
    expect(newKey).not.toBe(oldKey);
    expect(fake.mintedKeys.has(newKey)).toBe(true);
    expect(fake.mintedKeys.has(oldKey)).toBe(false);
    await admin
      .post(`/v1/tenants/${tenantId}/features`)
      .send({ key: "after_rotation", name: "After", type: "flag" })
      .expect(201);
    await drain(tenantId);
    expect((await admin.get(`/v1/tenants/${tenantId}/flexprice`)).body.counts.failed).toBe(0);
    expect(fake.requests.some((r) => r.path === "/features" && r.apiKey === newKey)).toBe(true);
  });

  it("rotate-key refuses a tenant whose key staff pasted by hand", async () => {
    const tenantId = (
      await db.kysely
        .insertInto("tenant")
        .values({ name: `${PREFIX}${randomUUID()}`, api_key_hash: randomUUID() })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    await admin
      .put(`/v1/tenants/${tenantId}/flexprice/api-key`)
      .send({ api_key: "sk_pasted" })
      .expect(204);
    await admin.post(`/v1/tenants/${tenantId}/flexprice/rotate-key`).expect(409);
  });
});
