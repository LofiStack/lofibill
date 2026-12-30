import { randomUUID } from "node:crypto";
import { type Kysely, sql } from "kysely";

import type { TestingModule } from "@nestjs/testing";
import { Test } from "@nestjs/testing";

import { AppConfigModule } from "@/config/config.module.js";
import { DatabaseModule } from "@/database/database.module.js";
import { DatabaseService } from "@/database/database.service.js";
import type { Database } from "@/database/database.types.js";
import { FlexpriceSyncRepository } from "@/modules/flexprice-sync/flexprice-sync.repository.js";

// Every tenant this suite creates is named with this prefix, so leftovers from a crashed run are cleaned up.
const PREFIX = "flexprice-sync-e2e-";

describe("flexprice_sync repository (e2e, needs `pnpm api docker:up` and a migrated database)", () => {
  let moduleRef: TestingModule;
  let db: Kysely<Database>;
  let repository: FlexpriceSyncRepository;

  const cleanUp = async () => {
    const tenants = db.selectFrom("tenant").select("id").where("name", "like", `${PREFIX}%`);
    await db.deleteFrom("flexprice_sync").where("tenant_id", "in", tenants).execute();
    await db.deleteFrom("account").where("tenant_id", "in", tenants).execute();
    await db.deleteFrom("plan").where("tenant_id", "in", tenants).execute();
    await db.deleteFrom("feature").where("tenant_id", "in", tenants).execute();
    await db.deleteFrom("tenant").where("name", "like", `${PREFIX}%`).execute();
  };

  const createTenant = async (flexpriceKey: string | null = "ciphertext") =>
    (
      await db
        .insertInto("tenant")
        .values({
          name: `${PREFIX}${randomUUID()}`,
          api_key_hash: randomUUID(),
          flexprice_api_key_encrypted: flexpriceKey,
        })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;

  const createFeature = async (tenantId: string) =>
    (
      await db
        .insertInto("feature")
        .values({ tenant_id: tenantId, key: "sso", name: "SSO", type: "flag" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, DatabaseModule],
      providers: [FlexpriceSyncRepository],
    }).compile();
    db = moduleRef.get(DatabaseService).kysely;
    repository = moduleRef.get(FlexpriceSyncRepository);
    await cleanUp();
  });

  afterAll(async () => {
    await cleanUp();
    await moduleRef.close();
  });

  it("markDirty bumps version and resets status on a second call", async () => {
    const tenantId = await createTenant();
    const featureId = await createFeature(tenantId);

    const first = await repository.markDirty(tenantId, "feature", featureId);
    expect(first).toMatchObject({ status: "pending", version: 1, synced_version: 0, attempts: 0 });

    await repository.failPermanently(first.id, 1, "boom");
    const second = await repository.markDirty(tenantId, "feature", featureId);

    expect(second).toMatchObject({
      id: first.id,
      status: "pending",
      version: 2,
      attempts: 0,
      last_error: null,
    });
  });

  it("saveProgress stores the id and meta and leaves status and versions alone", async () => {
    const tenantId = await createTenant();
    const featureId = await createFeature(tenantId);
    const row = await repository.markDirty(tenantId, "feature", featureId);

    await expect(
      repository.saveProgress(row.id, 1, { flexpriceId: "fp_1", meta: { planId: "fp_1" } }, 60)
    ).resolves.toBe(true);

    const saved = await repository.findByEntity("feature", featureId);
    expect(saved).toMatchObject({
      flexprice_id: "fp_1",
      meta: { planId: "fp_1" },
      status: "pending",
      version: 1,
      synced_version: 0,
    });
  });

  it("saveProgress after complete(id, v) changes nothing and reports false", async () => {
    const tenantId = await createTenant();
    const featureId = await createFeature(tenantId);
    const row = await repository.markDirty(tenantId, "feature", featureId);
    await repository.complete(row.id, 1, { flexpriceId: "fp_done", meta: { priceId: "p2" } });

    await expect(
      repository.saveProgress(row.id, 1, { flexpriceId: "fp_stale", meta: { priceId: "p1" } }, 60)
    ).resolves.toBe(false);

    expect(await repository.findByEntity("feature", featureId)).toMatchObject({
      flexprice_id: "fp_done",
      meta: { priceId: "p2" },
    });
  });

  it("saveProgress renews the lease of a sync that is still making progress", async () => {
    const tenantId = await createTenant();
    const row = await repository.markDirty(tenantId, "feature", await createFeature(tenantId));
    await repository.claim(row.id, 60);
    // Nearly expired: without renewal, another worker could claim it mid-sync.
    await db
      .updateTable("flexprice_sync")
      .set({ locked_until: sql<Date>`now() + interval '1 second'` })
      .where("id", "=", row.id)
      .execute();

    await expect(
      repository.saveProgress(row.id, 1, { flexpriceId: "fp_1", meta: {} }, 120)
    ).resolves.toBe(true);

    const saved = await repository.findByEntity("feature", row.entity_id);
    expect(saved?.locked_until?.getTime()).toBeGreaterThan(Date.now() + 100_000);
    expect(await repository.claim(row.id, 60)).toBeUndefined();
  });

  it("saveProgress from a holder whose version is already synced renews nothing", async () => {
    const tenantId = await createTenant();
    const row = await repository.markDirty(tenantId, "feature", await createFeature(tenantId));
    await repository.claim(row.id, 60);
    await repository.complete(row.id, 1, { flexpriceId: "fp_done", meta: {} });

    await expect(
      repository.saveProgress(row.id, 1, { flexpriceId: "fp_stale", meta: {} }, 120)
    ).resolves.toBe(false);
    const saved = await repository.findByEntity("feature", row.entity_id);
    expect(saved).toMatchObject({ flexprice_id: "fp_done", locked_until: null });
  });

  it("claim returns the row once and then nothing until the lease expires", async () => {
    const tenantId = await createTenant();
    const row = await repository.markDirty(tenantId, "feature", await createFeature(tenantId));

    const claimed = await repository.claim(row.id, 60);
    expect(claimed).toMatchObject({ id: row.id, version: 1 });
    expect(claimed?.locked_until).toBeInstanceOf(Date);
    expect(await repository.claim(row.id, 60)).toBeUndefined();

    // Expire the lease by moving it into the past, instead of waiting for it.
    await db
      .updateTable("flexprice_sync")
      .set({ locked_until: sql<Date>`now() - interval '1 second'` })
      .where("id", "=", row.id)
      .execute();
    expect(await repository.claim(row.id, 60)).toMatchObject({ id: row.id });
  });

  it("claim returns nothing when synced_version equals version", async () => {
    const tenantId = await createTenant();
    const row = await repository.markDirty(tenantId, "feature", await createFeature(tenantId));
    await repository.claim(row.id, 60);
    await repository.complete(row.id, 1, { flexpriceId: "fp_1", meta: {} });

    expect(await repository.findByEntity("feature", row.entity_id)).toMatchObject({
      status: "synced",
      synced_version: 1,
      flexprice_id: "fp_1",
      locked_until: null,
    });
    expect(await repository.claim(row.id, 60)).toBeUndefined();
  });

  it("complete leaves the row pending when version moved on during the sync", async () => {
    const tenantId = await createTenant();
    const featureId = await createFeature(tenantId);
    const row = await repository.markDirty(tenantId, "feature", featureId);
    await repository.claim(row.id, 60);
    await repository.markDirty(tenantId, "feature", featureId); // edited while syncing

    await repository.complete(row.id, 1, { flexpriceId: "fp_1", meta: { price_id: "price_1" } });

    const after = await repository.findByEntity("feature", featureId);
    expect(after).toMatchObject({
      status: "pending",
      version: 2,
      synced_version: 1,
      flexprice_id: "fp_1",
      meta: { price_id: "price_1" },
      locked_until: null,
    });
    expect(after?.synced_at).toBeInstanceOf(Date);
    // Claimable again for the newer version.
    expect(await repository.claim(row.id, 60)).toMatchObject({ version: 2 });
  });

  it("complete never moves synced_version backwards", async () => {
    const tenantId = await createTenant();
    const featureId = await createFeature(tenantId);
    const row = await repository.markDirty(tenantId, "feature", featureId);
    await repository.claim(row.id, 60);
    await repository.markDirty(tenantId, "feature", featureId);
    await repository.complete(row.id, 2, { flexpriceId: "fp_1", meta: {} });

    // A late worker that held the expired v1 lease finishes after v2 was synced.
    await repository.complete(row.id, 1, { flexpriceId: "fp_1", meta: {} });

    expect(await repository.findByEntity("feature", featureId)).toMatchObject({
      status: "synced",
      version: 2,
      synced_version: 2,
    });
  });

  it.each([
    ["failPermanently", (id: string) => repository.failPermanently(id, 1, "422 rejected")],
    [
      "retryLater",
      (id: string) => repository.retryLater(id, 1, "503", new Date("2999-01-01T00:00:00Z")),
    ],
  ] as const)(
    "%s with a stale claimedVersion leaves the row pending, due and unlocked",
    async (_, fail) => {
      const tenantId = await createTenant();
      const featureId = await createFeature(tenantId);
      const row = await repository.markDirty(tenantId, "feature", featureId);
      await repository.claim(row.id, 60);
      await repository.markDirty(tenantId, "feature", featureId); // edited while syncing v1

      await fail(row.id);

      const after = await repository.findByEntity("feature", featureId);
      expect(after).toMatchObject({
        status: "pending",
        version: 2,
        attempts: 0,
        last_error: null,
        locked_until: null,
      });
      expect((await repository.listDue(1000)).map((due) => due.id)).toContain(row.id);
    }
  );

  it.each([
    ["failPermanently", (id: string) => repository.failPermanently(id, 1, "422 rejected")],
    [
      "retryLater",
      (id: string) => repository.retryLater(id, 1, "503", new Date("2999-01-01T00:00:00Z")),
    ],
  ] as const)("a late %s for an already synced version changes nothing", async (_, fail) => {
    const tenantId = await createTenant();
    const row = await repository.markDirty(tenantId, "feature", await createFeature(tenantId));
    // Worker A claimed v1, its lease expired, worker B claimed v1 again and synced it.
    await repository.claim(row.id, 60);
    await repository.complete(row.id, 1, { flexpriceId: "fp_1", meta: {} });
    const synced = await repository.findByEntity("feature", row.entity_id);

    await fail(row.id); // worker A finally reports its failure

    expect(await repository.findByEntity("feature", row.entity_id)).toEqual(synced);
  });

  it("failPermanently and retryLater with the current version record the failure", async () => {
    const tenantId = await createTenant();
    const row = await repository.markDirty(tenantId, "feature", await createFeature(tenantId));
    await repository.claim(row.id, 60);
    const later = new Date("2999-01-01T00:00:00Z");

    await repository.retryLater(row.id, 1, "503", later);
    expect(await repository.findByEntity("feature", row.entity_id)).toMatchObject({
      status: "pending",
      attempts: 1,
      last_error: "503",
      next_attempt_at: later,
      locked_until: null,
    });

    await repository.failPermanently(row.id, 1, "422");
    expect(await repository.findByEntity("feature", row.entity_id)).toMatchObject({
      status: "failed",
      attempts: 2,
      last_error: "422",
    });
  });

  it("listDue skips tenants without a Flexprice key", async () => {
    const withKey = await createTenant();
    const withoutKey = await createTenant(null);
    const due = await repository.markDirty(withKey, "feature", await createFeature(withKey));
    const locked = await repository.markDirty(withKey, "plan", randomUUID());
    await repository.claim(locked.id, 60);
    const later = await repository.markDirty(withKey, "account", randomUUID());
    await repository.deferWithoutAttempt(later.id, new Date("2999-01-01T00:00:00Z"));
    const keyless = await repository.markDirty(
      withoutKey,
      "feature",
      await createFeature(withoutKey)
    );

    const ids = (await repository.listDue(1000)).map((row) => row.id);

    expect(ids).toContain(due.id);
    expect(ids).not.toContain(locked.id);
    expect(ids).not.toContain(later.id);
    expect(ids).not.toContain(keyless.id);
  });

  it("retry only moves failed rows", async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    const row = await repository.markDirty(tenantId, "feature", await createFeature(tenantId));

    expect(await repository.retry(tenantId, row.id)).toBe(false);

    await repository.retryLater(row.id, 1, "503", new Date("2999-01-01T00:00:00Z"));
    await repository.failPermanently(row.id, 1, "gave up");
    expect(await repository.claim(row.id, 60)).toBeUndefined(); // a failed row is never claimed
    expect(await repository.retry(otherTenantId, row.id)).toBe(false);
    expect(await repository.retry(tenantId, row.id)).toBe(true);

    expect(await repository.findByEntity("feature", row.entity_id)).toMatchObject({
      status: "pending",
      attempts: 0,
      last_error: null,
    });
    expect(await repository.countByStatus(tenantId)).toEqual({ pending: 1, synced: 0, failed: 0 });
  });

  it("retryAllFailed requeues only this tenant's failed rows", async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    const failRow = async (tenant: string) => {
      const row = await repository.markDirty(tenant, "plan", randomUUID());
      await repository.failPermanently(row.id, 1, "401");
      return row;
    };
    const a = await failRow(tenantId);
    await failRow(tenantId);
    const other = await failRow(otherTenantId);
    await repository.markDirty(tenantId, "account", randomUUID()); // pending, untouched

    expect(await repository.retryAllFailed(tenantId)).toBe(2);
    expect(await repository.findByEntity("plan", a.entity_id)).toMatchObject({
      status: "pending",
      attempts: 0,
      last_error: null,
    });
    expect(await repository.findByEntity("plan", other.entity_id)).toMatchObject({
      status: "failed",
    });
    expect(await repository.retryAllFailed(tenantId)).toBe(0);
  });

  it("makePendingDue makes only this tenant's pending rows due now", async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    const later = new Date(Date.now() + 60 * 60_000);
    const putOff = async (tenant: string) => {
      const row = await repository.markDirty(tenant, "feature", randomUUID());
      await repository.deferWithoutAttempt(row.id, later);
      return row;
    };
    const mine = await putOff(tenantId);
    const other = await putOff(otherTenantId);
    const failed = await repository.markDirty(tenantId, "plan", randomUUID());
    await repository.failPermanently(failed.id, 1, "401");
    await db
      .updateTable("flexprice_sync")
      .set({ next_attempt_at: later })
      .where("id", "=", failed.id)
      .execute();

    await repository.makePendingDue(tenantId);
    const dueAt = async (id: string) =>
      (
        await db
          .selectFrom("flexprice_sync")
          .select("next_attempt_at")
          .where("id", "=", id)
          .executeTakeFirstOrThrow()
      ).next_attempt_at.getTime();
    expect(await dueAt(mine.id)).toBeLessThanOrEqual(Date.now());
    expect(await dueAt(other.id)).toBe(later.getTime());
    expect(await dueAt(failed.id)).toBe(later.getTime());
  });

  it("retryParentFailedChildren requeues only this tenant's rows that failed on a parent", async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    const fail = async (tenant: string, error: string) => {
      const row = await repository.markDirty(tenant, "plan", randomUUID());
      await repository.failPermanently(row.id, 1, error);
      return row;
    };
    const child = await fail(tenantId, "parent feature failed");
    const own = await fail(tenantId, "Flexprice responded 400: bad");
    const other = await fail(otherTenantId, "parent feature failed");

    expect(await repository.retryParentFailedChildren(tenantId)).toBe(1);
    expect(await repository.findByEntity("plan", child.entity_id)).toMatchObject({
      status: "pending",
      attempts: 0,
      last_error: null,
    });
    expect(await repository.findByEntity("plan", own.entity_id)).toMatchObject({
      status: "failed",
    });
    expect(await repository.findByEntity("plan", other.entity_id)).toMatchObject({
      status: "failed",
    });
  });

  it("retryFailedWith requeues only this tenant's failed rows with exactly that error", async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    const error = `parent plan ${randomUUID()} failed`;
    const fail = async (tenant: string, message: string) => {
      const row = await repository.markDirty(tenant, "subscription", randomUUID());
      await repository.failPermanently(row.id, 1, message);
      return row.entity_id;
    };
    const child = await fail(tenantId, error);
    const untouched = [
      await fail(tenantId, `parent plan ${randomUUID()} failed`),
      await fail(tenantId, `${error}: more`),
      await fail(otherTenantId, error),
    ];

    expect(await repository.retryFailedWith(tenantId, error)).toBe(1);
    const requeued = await repository.findByEntity("subscription", child);
    expect(requeued).toMatchObject({ status: "pending", attempts: 0, last_error: null });
    expect(requeued?.next_attempt_at.getTime()).toBeLessThanOrEqual(Date.now());
    for (const entityId of untouched) {
      expect(await repository.findByEntity("subscription", entityId)).toMatchObject({
        status: "failed",
      });
    }
    // Staff retrying a parent still matches this wording.
    expect(await repository.retryParentFailedChildren(tenantId)).toBe(2);
  });

  it("backfillTenant is idempotent and scoped to one tenant", async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    await createFeature(tenantId);
    await createFeature(otherTenantId);
    await db
      .insertInto("plan")
      .values({
        tenant_id: tenantId,
        code: "pro",
        name: "Pro",
        currency: "USD",
        amount: 2900,
        billing_interval: "month",
      })
      .execute();
    await db
      .insertInto("account")
      .values({ tenant_id: tenantId, name: "Acme", email: "billing@acme.test", currency: "USD" })
      .execute();

    expect(await repository.backfillTenant(tenantId)).toBe(3);
    expect(await repository.backfillTenant(tenantId)).toBe(0);

    const rows = await repository.listByTenant(tenantId, { limit: 10 });
    expect(rows.map((row) => row.entity_type).sort()).toEqual(["account", "feature", "plan"]);
    expect(await repository.listByTenant(otherTenantId, { limit: 10 })).toEqual([]);
    expect(await repository.listByTenant(tenantId, { status: "synced", limit: 10 })).toEqual([]);
    expect(
      await repository.listByTenant(tenantId, { afterId: rows[0].id, limit: 10 })
    ).toHaveLength(2);
  });
});
