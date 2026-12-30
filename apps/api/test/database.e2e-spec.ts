import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import type { Kysely } from "kysely";
import { Migrator } from "kysely/migration";

import { PasswordHasher } from "@nestjs/authentication";
import type { TestingModule } from "@nestjs/testing";
import { Test } from "@nestjs/testing";

import { AppConfigModule } from "@/config/config.module.js";
import { DatabaseModule } from "@/database/database.module.js";
import { DatabaseService } from "@/database/database.service.js";
import type { Database } from "@/database/database.types.js";
import { migrationProvider } from "@/database/migrations/index.js";
import { seedSuperAdmin } from "@/database/seed/seed-superadmin.js";

describe("user table (e2e, needs `pnpm api docker:up`)", () => {
  let moduleRef: TestingModule;
  let service: DatabaseService;
  let db: Kysely<Database>;
  const createdIds: string[] = [];

  const insertUser = async (
    overrides: { email?: string; role?: "SuperAdmin" | "Admin" | "Viewer" } = {}
  ) => {
    const user = await db
      .insertInto("user")
      .values({
        name: "Test User",
        email: `${randomUUID()}@example.com`,
        password: "hash",
        ...overrides,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    createdIds.push(user.id);
    return user;
  };

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, DatabaseModule],
    }).compile();
    service = moduleRef.get(DatabaseService);
    db = service.kysely;

    const { error } = await new Migrator({ db, provider: migrationProvider }).migrateToLatest();
    if (error) throw error;
  });

  afterAll(async () => {
    if (createdIds.length > 0) await db.deleteFrom("user").where("id", "in", createdIds).execute();
    await moduleRef.close();
  });

  it("fills in the defaults and returns snake_case columns", async () => {
    const user = await insertUser();

    expect(user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(user).toMatchObject({ role: "Viewer", status: "Active", email_verified: false });
    expect(user.created_at).toBeInstanceOf(Date);
    expect(user.updated_at).toBeInstanceOf(Date);
  });

  it("rejects a duplicate email", async () => {
    const { email } = await insertUser();
    await expect(insertUser({ email })).rejects.toThrow(/duplicate key/);
  });

  it("rejects an email that isn't lowercase", async () => {
    await expect(insertUser({ email: `${randomUUID()}@Example.COM` })).rejects.toThrow(
      /user_email_lowercase_check/
    );
  });

  it("bumps updated_at on update and leaves created_at alone", async () => {
    const user = await insertUser();
    await setTimeout(20);

    const updated = await db
      .updateTable("user")
      .set({ name: "Renamed" })
      .where("id", "=", user.id)
      .returningAll()
      .executeTakeFirstOrThrow();

    expect(updated.updated_at.getTime()).toBeGreaterThan(user.updated_at.getTime());
    expect(updated.created_at).toEqual(user.created_at);
  });

  describe("withTransaction", () => {
    const emailOf = () => `${randomUUID()}@example.com`;
    const countByEmail = async (email: string) =>
      (await db.selectFrom("user").select("id").where("email", "=", email).execute()).length;

    it("commits when the callback resolves", async () => {
      const email = emailOf();
      const user = await service.withTransaction((trx) =>
        trx
          .insertInto("user")
          .values({ name: "Tx", email, password: "hash" })
          .returning("id")
          .executeTakeFirstOrThrow()
      );
      createdIds.push(user.id);

      expect(await countByEmail(email)).toBe(1);
    });

    it("rolls back everything when the callback throws", async () => {
      const email = emailOf();
      await expect(
        service.withTransaction(async (trx) => {
          await trx.insertInto("user").values({ name: "Tx", email, password: "hash" }).execute();
          throw new Error("abort");
        })
      ).rejects.toThrow("abort");

      expect(await countByEmail(email)).toBe(0);
    });
  });

  it("rejects a role outside the allowed values", async () => {
    // Kysely's types block this at compile time, so go around them to prove the database does too.
    const badInsert = db
      .insertInto("user")
      .values({
        name: "x",
        email: `${randomUUID()}@example.com`,
        password: "hash",
        role: "Owner" as "Admin",
      })
      .execute();
    await expect(badInsert).rejects.toThrow(/user_role_check/);
  });

  describe("seedSuperAdmin", () => {
    // Runs in a transaction that is always rolled back, so it never touches real users.
    const inRolledBackTransaction = async (fn: (trx: Kysely<Database>) => Promise<void>) => {
      const rollback = new Error("rollback");
      await expect(
        service.withTransaction(async (trx) => {
          await trx.deleteFrom("user").where("role", "=", "SuperAdmin").execute();
          await fn(trx);
          throw rollback;
        })
      ).rejects.toBe(rollback);
    };

    it("creates a verified SuperAdmin with a hashed password", async () => {
      const hasher = new PasswordHasher({ logN: 10 });
      const email = `${randomUUID()}@example.com`;

      await inRolledBackTransaction(async (trx) => {
        const passwordHash = await hasher.hash("correct horse battery");
        expect(await seedSuperAdmin(trx, { name: "Root", email, passwordHash })).toBe("created");

        const user = await trx
          .selectFrom("user")
          .selectAll()
          .where("email", "=", email)
          .executeTakeFirstOrThrow();
        expect(user).toMatchObject({
          name: "Root",
          role: "SuperAdmin",
          status: "Active",
          email_verified: true,
        });
        expect(user.password).not.toContain("correct horse");
        expect(await hasher.verify("correct horse battery", user.password)).toBe(true);
      });
    });

    it("does nothing when a SuperAdmin already exists, leaving it untouched", async () => {
      await inRolledBackTransaction(async (trx) => {
        const first = {
          name: "Root",
          email: `${randomUUID()}@example.com`,
          passwordHash: "hash-1",
        };
        const second = {
          name: "Other",
          email: `${randomUUID()}@example.com`,
          passwordHash: "hash-2",
        };

        expect(await seedSuperAdmin(trx, first)).toBe("created");
        expect(await seedSuperAdmin(trx, second)).toBe("exists");

        const admins = await trx
          .selectFrom("user")
          .selectAll()
          .where("role", "=", "SuperAdmin")
          .execute();
        expect(admins).toHaveLength(1);
        expect(admins[0]).toMatchObject({ email: first.email, password: "hash-1" });
      });
    });
  });

  describe("tenant table", () => {
    const tenantIds: string[] = [];
    const insertTenant = async (
      overrides: { name?: string; api_key_hash?: string; sandbox_api_key_hash?: string } = {}
    ) => {
      const tenant = await db
        .insertInto("tenant")
        .values({
          name: `db-e2e-${randomUUID()}`,
          api_key_hash: randomUUID(),
          ...overrides,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      tenantIds.push(tenant.id);
      return tenant;
    };

    afterAll(async () => {
      if (tenantIds.length > 0) {
        await db.deleteFrom("tenant").where("id", "in", tenantIds).execute();
      }
    });

    it("generates a UUIDv7 id and the timestamps", async () => {
      const tenant = await insertTenant();

      expect(tenant.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(tenant.created_at).toBeInstanceOf(Date);
    });

    it("rejects a duplicate name and a duplicate api_key_hash", async () => {
      const { name, api_key_hash } = await insertTenant();

      await expect(insertTenant({ name })).rejects.toThrow(/tenant_name_key/);
      await expect(insertTenant({ api_key_hash })).rejects.toThrow(/tenant_api_key_hash_key/);
    });

    it("allows no sandbox key hash, but rejects a duplicate one", async () => {
      const sandbox = randomUUID();
      const first = await insertTenant();
      expect(first.sandbox_api_key_hash).toBeNull();
      await insertTenant({ sandbox_api_key_hash: sandbox });

      await expect(insertTenant({ sandbox_api_key_hash: sandbox })).rejects.toThrow(
        /tenant_sandbox_api_key_hash_key/
      );
    });

    it("bumps updated_at on update and leaves created_at alone", async () => {
      const tenant = await insertTenant();
      await setTimeout(20);

      const updated = await db
        .updateTable("tenant")
        .set({ name: `db-e2e-${randomUUID()}` })
        .where("id", "=", tenant.id)
        .returningAll()
        .executeTakeFirstOrThrow();

      expect(updated.updated_at.getTime()).toBeGreaterThan(tenant.updated_at.getTime());
      expect(updated.created_at).toEqual(tenant.created_at);
    });
  });

  describe("plan_feature and subscription tables", () => {
    const tenantIds: string[] = [];

    const insertTenant = async () => {
      const tenant = await db
        .insertInto("tenant")
        .values({
          name: `db-e2e-${randomUUID()}`,
          api_key_hash: randomUUID(),
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      tenantIds.push(tenant.id);
      return tenant.id;
    };
    const insertPlan = (tenantId: string) =>
      db
        .insertInto("plan")
        .values({
          tenant_id: tenantId,
          code: "pro",
          name: "Pro",
          currency: "USD",
          amount: 2900,
          billing_interval: "month",
          archived_at: null,
          description: null,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
    const insertFeature = (tenantId: string) =>
      db
        .insertInto("feature")
        .values({
          tenant_id: tenantId,
          key: "api_calls",
          name: "API calls",
          type: "quota",
          unit: "request",
          description: null,
          archived_at: null,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
    const insertEntitlement = (tenantId: string, planId: string, featureId: string) =>
      db
        .insertInto("plan_feature")
        .values({
          tenant_id: tenantId,
          plan_id: planId,
          feature_id: featureId,
          limit_value: 100_000,
          reset_period: "month",
          enforcement: "hard",
        })
        .returningAll()
        .executeTakeFirstOrThrow();
    const insertAccount = (tenantId: string) =>
      db
        .insertInto("account")
        .values({
          tenant_id: tenantId,
          name: "Acme",
          email: `${randomUUID()}@example.com`,
          currency: "USD",
          country: null,
          time_zone: null,
          closed_at: null,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
    const insertSubscription = (
      tenantId: string,
      accountId: string,
      planId: string,
      idempotencyKey: string = randomUUID()
    ) =>
      db
        .insertInto("subscription")
        .values({
          tenant_id: tenantId,
          account_id: accountId,
          plan_id: planId,
          currency: "USD",
          amount: 2900,
          billing_interval: "month",
          interval_count: 1,
          trial_days: 0,
          trial_ends_at: null,
          canceled_at: null,
          idempotency_key: idempotencyKey,
        })
        .returning("id")
        .executeTakeFirstOrThrow();

    afterAll(async () => {
      if (tenantIds.length === 0) return;
      await db.deleteFrom("subscription_entitlement").where("tenant_id", "in", tenantIds).execute();
      await db.deleteFrom("subscription").where("tenant_id", "in", tenantIds).execute();
      await db.deleteFrom("plan_feature").where("tenant_id", "in", tenantIds).execute();
      await db.deleteFrom("plan").where("tenant_id", "in", tenantIds).execute();
      await db.deleteFrom("feature").where("tenant_id", "in", tenantIds).execute();
      await db.deleteFrom("account").where("tenant_id", "in", tenantIds).execute();
      await db.deleteFrom("tenant").where("id", "in", tenantIds).execute();
    });

    it("links a plan to a feature of the same tenant and returns limit_value as a number", async () => {
      const tenantId = await insertTenant();
      const plan = await insertPlan(tenantId);
      const feature = await insertFeature(tenantId);

      const row = await insertEntitlement(tenantId, plan.id, feature.id);

      expect(row.limit_value).toBe(100_000);
      expect(row).toMatchObject({ is_enabled: true, reset_period: "month", enforcement: "hard" });
    });

    it("rejects a plan granting another tenant's feature, whichever tenant_id is claimed", async () => {
      const tenantA = await insertTenant();
      const tenantB = await insertTenant();
      const plan = await insertPlan(tenantA);
      const feature = await insertFeature(tenantB);

      await expect(insertEntitlement(tenantA, plan.id, feature.id)).rejects.toThrow(
        /plan_feature_feature_fkey/
      );
      await expect(insertEntitlement(tenantB, plan.id, feature.id)).rejects.toThrow(
        /plan_feature_plan_fkey/
      );
    });

    it("rejects a negative limit and the same feature twice on one plan", async () => {
      const tenantId = await insertTenant();
      const plan = await insertPlan(tenantId);
      const feature = await insertFeature(tenantId);
      await insertEntitlement(tenantId, plan.id, feature.id);

      await expect(insertEntitlement(tenantId, plan.id, feature.id)).rejects.toThrow(
        /plan_feature_plan_id_feature_id_key/
      );
      await expect(
        db
          .updateTable("plan_feature")
          .set({ limit_value: -1 })
          .where("plan_id", "=", plan.id)
          .execute()
      ).rejects.toThrow(/plan_feature_limit_value_check/);
    });

    it("rejects a subscription linking another tenant's account or plan", async () => {
      const tenantA = await insertTenant();
      const tenantB = await insertTenant();
      const account = await insertAccount(tenantA);
      const plan = await insertPlan(tenantA);
      const foreignAccount = await insertAccount(tenantB);
      const foreignPlan = await insertPlan(tenantB);

      await expect(insertSubscription(tenantA, foreignAccount.id, plan.id)).rejects.toThrow(
        /subscription_account_fkey/
      );
      await expect(insertSubscription(tenantA, account.id, foreignPlan.id)).rejects.toThrow(
        /subscription_plan_fkey/
      );
    });

    it("allows one live subscription per account", async () => {
      const tenantId = await insertTenant();
      const account = await insertAccount(tenantId);
      const plan = await insertPlan(tenantId);
      const first = await insertSubscription(tenantId, account.id, plan.id);

      await expect(insertSubscription(tenantId, account.id, plan.id)).rejects.toThrow(
        /subscription_account_id_live_key/
      );

      await db
        .updateTable("subscription")
        .set({ canceled_at: new Date() })
        .where("id", "=", first.id)
        .execute();
      await expect(insertSubscription(tenantId, account.id, plan.id)).resolves.toBeDefined();
    });

    it("rejects a repeated idempotency key within a tenant only", async () => {
      const key = randomUUID();
      const tenantA = await insertTenant();
      const planA = await insertPlan(tenantA);
      await insertSubscription(tenantA, (await insertAccount(tenantA)).id, planA.id, key);

      await expect(
        insertSubscription(tenantA, (await insertAccount(tenantA)).id, planA.id, key)
      ).rejects.toThrow(/subscription_tenant_id_idempotency_key_key/);

      const tenantB = await insertTenant();
      const planB = await insertPlan(tenantB);
      await expect(
        insertSubscription(tenantB, (await insertAccount(tenantB)).id, planB.id, key)
      ).resolves.toBeDefined();
    });

    it("keeps a subscription's entitlements in its tenant, one per feature", async () => {
      const tenantId = await insertTenant();
      const account = await insertAccount(tenantId);
      const plan = await insertPlan(tenantId);
      const subscription = await insertSubscription(tenantId, account.id, plan.id);
      const feature = await insertFeature(tenantId);
      const foreignTenantId = await insertTenant();
      const foreignFeature = await insertFeature(foreignTenantId);
      const insert = (featureId: string, tenant = tenantId) =>
        db
          .insertInto("subscription_entitlement")
          .values({
            tenant_id: tenant,
            subscription_id: subscription.id,
            feature_id: featureId,
            limit_value: 100_000,
            reset_period: "month",
            enforcement: "hard",
          })
          .execute();
      await insert(feature.id);

      await expect(insert(foreignFeature.id)).rejects.toThrow(
        /subscription_entitlement_feature_fkey/
      );
      // The feature is that tenant's own, so only the subscription's key can object.
      await expect(insert(foreignFeature.id, foreignTenantId)).rejects.toThrow(
        /subscription_entitlement_subscription_fkey/
      );
      await expect(insert(feature.id)).rejects.toThrow(
        /subscription_entitlement_subscription_id_feature_id_key/
      );
    });
  });
});
