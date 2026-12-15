import { Policy } from "@nestjs/authorization";

import type { UserPublic } from "@/database/types/user.table.js";

import { ANY_STAFF, hasRole } from "./roles.js";

/**
 * Tenants, accounts and the catalog: every staff member can look, a SuperAdmin or Admin can change
 * tenants and the catalog. Accounts are read-only for staff. Staff work across all tenants, so nothing here is scoped to one.
 */
@Policy()
export class BillingPolicy {
  read(user: UserPublic | null): boolean {
    return hasRole(user, ...ANY_STAFF);
  }

  write(user: UserPublic | null): boolean {
    return hasRole(user, "SuperAdmin", "Admin");
  }
}
