import { Policy } from "@nestjs/authorization";

import type { UserPublic } from "@/database/types/user.table.js";

import { ANY_STAFF, hasRole } from "./roles.js";

/** Staff accounts: every staff member can look, only a SuperAdmin can change who has access. */
@Policy()
export class UserPolicy {
  read(user: UserPublic | null): boolean {
    return hasRole(user, ...ANY_STAFF);
  }

  manage(user: UserPublic | null): boolean {
    return hasRole(user, "SuperAdmin");
  }
}
