import type { MigrationProvider } from "kysely/migration";

import * as createUserTable from "./2026-12-01T000000_create-user-table.js";
import * as createTenantTable from "./2026-12-02T000000_create-tenant-table.js";
import * as createAccountTable from "./2026-12-04T000000_create-account-table.js";
import * as createPlanTable from "./2026-12-05T000000_create-plan-table.js";
import * as createFeatureTable from "./2026-12-06T000000_create-feature-table.js";
import * as createPlanFeatureTable from "./2026-12-07T000000_create-plan-feature-table.js";
import * as addTenantSandboxApiKeyHash from "./2026-12-08T000000_add-tenant-sandbox-api-key-hash.js";
import * as addTenantFlexpriceApiKey from "./2026-12-18T000000_add-tenant-flexprice-api-key.js";
import * as createFlexpriceSyncTable from "./2026-12-18T000001_create-flexprice-sync-table.js";
import * as allowTenantSyncEntity from "./2026-12-19T000000_allow-tenant-sync-entity.js";
import * as addAccountTenantIdIdKey from "./2026-12-24T000000_add-account-tenant-id-id-key.js";
import * as createSubscriptionTables from "./2026-12-24T000001_create-subscription-tables.js";
import * as allowSubscriptionSyncEntity from "./2026-12-24T000002_allow-subscription-sync-entity.js";

/**
 * Registered statically (instead of scanning a folder) so migrations are type-checked, bundled by
 * `nest build` and found the same way in dev and production. Kysely runs them in key order, so
 * prefix each name with a timestamp and append new ones at the end.
 */
export const migrationProvider: MigrationProvider = {
  async getMigrations() {
    return {
      "2026-12-01T000000_create-user-table": createUserTable,
      "2026-12-02T000000_create-tenant-table": createTenantTable,
      "2026-12-04T000000_create-account-table": createAccountTable,
      "2026-12-05T000000_create-plan-table": createPlanTable,
      "2026-12-06T000000_create-feature-table": createFeatureTable,
      "2026-12-07T000000_create-plan-feature-table": createPlanFeatureTable,
      "2026-12-08T000000_add-tenant-sandbox-api-key-hash": addTenantSandboxApiKeyHash,
      "2026-12-18T000000_add-tenant-flexprice-api-key": addTenantFlexpriceApiKey,
      "2026-12-18T000001_create-flexprice-sync-table": createFlexpriceSyncTable,
      "2026-12-19T000000_allow-tenant-sync-entity": allowTenantSyncEntity,
      "2026-12-24T000000_add-account-tenant-id-id-key": addAccountTenantIdIdKey,
      "2026-12-24T000001_create-subscription-tables": createSubscriptionTables,
      "2026-12-24T000002_allow-subscription-sync-entity": allowSubscriptionSyncEntity,
    };
  },
};
