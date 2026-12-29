import type { AccountTable } from "./types/account.table.js";
import type { FeatureTable } from "./types/feature.table.js";
import type { FlexpriceSyncTable } from "./types/flexprice-sync.table.js";
import type { PlanTable } from "./types/plan.table.js";
import type { PlanFeatureTable } from "./types/plan-feature.table.js";
import type { SubscriptionTable } from "./types/subscription.table.js";
import type { SubscriptionEntitlementTable } from "./types/subscription-entitlement.table.js";
import type { TenantTable } from "./types/tenant.table.js";
import type { UserTable } from "./types/user.table.js";

/** Every table, keyed by its Postgres name. Add a line here for each new `types/*.table.ts`. */
export interface Database {
  account: AccountTable;
  feature: FeatureTable;
  flexprice_sync: FlexpriceSyncTable;
  plan: PlanTable;
  plan_feature: PlanFeatureTable;
  subscription: SubscriptionTable;
  subscription_entitlement: SubscriptionEntitlementTable;
  tenant: TenantTable;
  user: UserTable;
}
