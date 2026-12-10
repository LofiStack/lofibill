import type { AccountTable } from "./types/account.table.js";
import type { PlanTable } from "./types/plan.table.js";
import type { TenantTable } from "./types/tenant.table.js";
import type { UserTable } from "./types/user.table.js";

/** Every table, keyed by its Postgres name. Add a line here for each new `types/*.table.ts`. */
export interface Database {
  account: AccountTable;
  plan: PlanTable;
  tenant: TenantTable;
  user: UserTable;
}
