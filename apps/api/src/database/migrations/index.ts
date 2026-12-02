import type { MigrationProvider } from "kysely/migration";

import * as createUserTable from "./2026-12-01T000000_create-user-table.js";
import * as createTenantTable from "./2026-12-02T000000_create-tenant-table.js";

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
    };
  },
};
