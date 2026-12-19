import { randomUUID } from "node:crypto";

import { PasswordHasher } from "@nestjs/authentication";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";

import { AppModule } from "@/app.module.js";
import { configureApp } from "@/configure-app.js";
import { DatabaseService } from "@/database/database.service.js";
import { FlexpriceSyncRepository } from "@/modules/flexprice-sync/flexprice-sync.repository.js";
import { TenantRepository } from "@/modules/tenant/tenant.repository.js";

import { type Agent, cleanUpStaff, hasher, signInAs } from "./helpers/staff.js";

const PREFIX = "flexprice-e2e-";
const SECRET = `fp_live_${randomUUID()}`;

describe("flexprice sync routes (e2e, needs `pnpm api docker:up` and a migrated database)", () => {
  let app: NestExpressApplication;
  let db: DatabaseService;
  let admin: Agent;
  let viewer: Agent;
  /** Every response body this suite saw, to scan for the key. */
  const bodies: string[] = [];
  const seen = <T extends { text: string }>(res: T): T => {
    bodies.push(res.text, JSON.stringify((res as { headers?: unknown }).headers ?? {}));
    return res;
  };

  const cleanUp = async () => {
    const tenants = db.kysely.selectFrom("tenant").select("id").where("name", "like", `${PREFIX}%`);
    await db.kysely.deleteFrom("flexprice_sync").where("tenant_id", "in", tenants).execute();
    await db.kysely.deleteFrom("feature").where("tenant_id", "in", tenants).execute();
    await db.kysely.deleteFrom("tenant").where("name", "like", `${PREFIX}%`).execute();
  };

  const createTenant = async () =>
    (
      await db.kysely
        .insertInto("tenant")
        .values({ name: `${PREFIX}${randomUUID()}`, api_key_hash: randomUUID() })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;

  /** Inserted directly so no sync row exists yet: the backfill has to create them. */
  const createFeatures = (tenantId: string, count: number) =>
    db.kysely
      .insertInto("feature")
      .values(
        Array.from({ length: count }, (_, i) => ({
          tenant_id: tenantId,
          key: `f${i}`,
          name: `F${i}`,
          type: "flag" as const,
        }))
      )
      .execute();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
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

  it("PUT api-key as Admin returns 204 and status shows connected", async () => {
    const tenantId = await createTenant();
    const before = seen(await admin.get(`/v1/tenants/${tenantId}/flexprice`).expect(200));
    expect(before.body.connected).toBe(false);

    const put = seen(
      await admin
        .put(`/v1/tenants/${tenantId}/flexprice/api-key`)
        .send({ api_key: SECRET })
        .expect(204)
    );
    expect(put.text).toBe("");

    const after = seen(await viewer.get(`/v1/tenants/${tenantId}/flexprice`).expect(200));
    expect(after.body.connected).toBe(true);

    const stored = await db.kysely
      .selectFrom("tenant")
      .select("flexprice_api_key_encrypted")
      .where("id", "=", tenantId)
      .executeTakeFirstOrThrow();
    expect(stored.flexprice_api_key_encrypted).not.toContain(SECRET);
  });

  it("PUT as a read-only role returns 403 and stores nothing", async () => {
    const tenantId = await createTenant();
    seen(
      await viewer
        .put(`/v1/tenants/${tenantId}/flexprice/api-key`)
        .send({ api_key: SECRET })
        .expect(403)
    );
    expect((await admin.get(`/v1/tenants/${tenantId}/flexprice`).expect(200)).body.connected).toBe(
      false
    );
  });

  it("PUT rejects an empty key (400) and an unknown tenant (404) without echoing the key", async () => {
    const tenantId = await createTenant();
    seen(
      await admin.put(`/v1/tenants/${tenantId}/flexprice/api-key`).send({ api_key: "" }).expect(400)
    );
    seen(
      await admin
        .put(`/v1/tenants/${randomUUID()}/flexprice/api-key`)
        .send({ api_key: SECRET })
        .expect(404)
    );
    seen(
      await admin
        .put(`/v1/tenants/${tenantId}/flexprice/api-key`)
        .send({ api_key: SECRET, extra: SECRET })
        .expect(400)
    );
  });

  it("status counts reflect backfilled rows", async () => {
    const tenantId = await createTenant();
    await createFeatures(tenantId, 2);
    await admin
      .put(`/v1/tenants/${tenantId}/flexprice/api-key`)
      .send({ api_key: SECRET })
      .expect(204);

    const status = seen(await admin.get(`/v1/tenants/${tenantId}/flexprice`).expect(200));
    expect(status.body).toEqual({ connected: true, counts: { pending: 2, synced: 0, failed: 0 } });

    // A second connect backfills nothing new.
    await admin
      .put(`/v1/tenants/${tenantId}/flexprice/api-key`)
      .send({ api_key: SECRET })
      .expect(204);
    const list = seen(
      await admin.get(`/v1/tenants/${tenantId}/flexprice/sync?limit=1`).expect(200)
    );
    expect(list.body.data).toHaveLength(1);
    expect(list.body.next_cursor).toBe(list.body.data[0].id);
    const next = seen(
      await admin
        .get(`/v1/tenants/${tenantId}/flexprice/sync?limit=1&cursor=${list.body.next_cursor}`)
        .expect(200)
    );
    expect(next.body.data).toHaveLength(1);
    expect(next.body.next_cursor).toBeNull();
    seen(await admin.get(`/v1/tenants/${tenantId}/flexprice/sync?status=failed`).expect(200));
  });

  it("saving a key requeues the tenant's failed rows", async () => {
    const tenantId = await createTenant();
    await createFeatures(tenantId, 2);
    await admin
      .put(`/v1/tenants/${tenantId}/flexprice/api-key`)
      .send({ api_key: "wrong" })
      .expect(204);
    await db.kysely
      .updateTable("flexprice_sync")
      .set({ status: "failed", attempts: 5, last_error: "401" })
      .where("tenant_id", "=", tenantId)
      .execute();

    await admin
      .put(`/v1/tenants/${tenantId}/flexprice/api-key`)
      .send({ api_key: SECRET })
      .expect(204);
    const status = seen(await admin.get(`/v1/tenants/${tenantId}/flexprice`).expect(200));
    expect(status.body.counts).toEqual({ pending: 2, synced: 0, failed: 0 });
  });

  it("rejects an oversized or non-string api_key with 400 and does not echo it", async () => {
    const tenantId = await createTenant();
    const oversized = `${SECRET}${"x".repeat(520)}`;
    for (const api_key of [oversized, 12345678, { nested: SECRET }]) {
      const res = seen(
        await admin.put(`/v1/tenants/${tenantId}/flexprice/api-key`).send({ api_key }).expect(400)
      );
      expect(res.text).not.toContain(SECRET);
      expect(res.text).not.toContain("12345678");
    }
  });

  it("retry moves a failed row to pending", async () => {
    const tenantId = await createTenant();
    await createFeatures(tenantId, 2);
    await admin
      .put(`/v1/tenants/${tenantId}/flexprice/api-key`)
      .send({ api_key: SECRET })
      .expect(204);
    const [failed, other] = await db.kysely
      .selectFrom("flexprice_sync")
      .select("id")
      .where("tenant_id", "=", tenantId)
      .orderBy("id")
      .execute();
    await db.kysely
      .updateTable("flexprice_sync")
      .set({ status: "failed", attempts: 5, last_error: "boom" })
      .where("id", "=", failed?.id as string)
      .execute();

    // A pending row is not retryable, nor is another tenant's.
    seen(await admin.post(`/v1/tenants/${tenantId}/flexprice/sync/${other?.id}/retry`).expect(404));
    const otherTenant = await createTenant();
    seen(
      await admin.post(`/v1/tenants/${otherTenant}/flexprice/sync/${failed?.id}/retry`).expect(404)
    );
    seen(
      await viewer.post(`/v1/tenants/${tenantId}/flexprice/sync/${failed?.id}/retry`).expect(403)
    );

    seen(
      await admin.post(`/v1/tenants/${tenantId}/flexprice/sync/${failed?.id}/retry`).expect(200)
    );
    const row = await db.kysely
      .selectFrom("flexprice_sync")
      .select(["status", "attempts", "last_error"])
      .where("id", "=", failed?.id as string)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ status: "pending", attempts: 0, last_error: null });
  });

  it("accepts a tenant sync row", async () => {
    const tenantId = await createTenant();
    await db.kysely
      .insertInto("flexprice_sync")
      .values({ tenant_id: tenantId, entity_type: "tenant", entity_id: tenantId })
      .execute();
    const row = await db.kysely
      .selectFrom("flexprice_sync")
      .select("entity_type")
      .where("entity_id", "=", tenantId)
      .executeTakeFirstOrThrow();
    expect(row.entity_type).toBe("tenant");
  });

  it("listDue returns a keyless tenant's tenant row but not its other rows", async () => {
    const tenantId = await createTenant();
    await db.kysely
      .insertInto("flexprice_sync")
      .values([
        { tenant_id: tenantId, entity_type: "tenant", entity_id: tenantId },
        { tenant_id: tenantId, entity_type: "feature", entity_id: randomUUID() },
      ])
      .execute();
    const due = await app.get(FlexpriceSyncRepository).listDue(1000);
    const mine = due.filter((r) => r.tenant_id === tenantId).map((r) => r.entity_type);
    expect(mine).toEqual(["tenant"]);
  });

  it("setFlexpriceKeyIfAbsent stores a key once and refuses to replace it", async () => {
    const tenantId = await createTenant();
    const repository = app.get(TenantRepository);
    expect(await repository.setFlexpriceKeyIfAbsent(tenantId, "v1.first")).toBe(true);
    expect(await repository.setFlexpriceKeyIfAbsent(tenantId, "v1.second")).toBe(false);
    expect(await repository.findFlexpriceKey(tenantId)).toBe("v1.first");
  });

  it("withLock lets one holder in at a time", async () => {
    const repository = app.get(FlexpriceSyncRepository);
    const key = `test-lock-${randomUUID()}`;
    const inner = await repository.withLock(key, async () =>
      repository.withLock(key, async () => 1)
    );
    expect(inner).toEqual({ busy: false, value: { busy: true } });
    expect(await repository.withLock(key, async () => 2)).toEqual({ busy: false, value: 2 });
  });

  it("the api key never appears in any response body", () => {
    expect(bodies.length).toBeGreaterThan(5);
    for (const body of bodies) expect(body).not.toContain(SECRET);
  });
});
