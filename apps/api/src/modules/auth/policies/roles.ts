import type { UserPublic, UserRole } from "@/database/types/user.table.js";

/** True for a signed-in, active user with one of the roles. A guest (null) never has a role. */
export const hasRole = (user: UserPublic | null, ...roles: UserRole[]): boolean =>
  user !== null && user.status === "Active" && roles.includes(user.role);

export const ANY_STAFF: UserRole[] = ["SuperAdmin", "Admin", "Viewer"];
