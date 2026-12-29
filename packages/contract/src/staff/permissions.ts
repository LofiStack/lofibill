import { USER_ROLES, type UserRole, type UserStatus } from "../common/index.js";

const ANY_STAFF: readonly UserRole[] = USER_ROLES;
const BILLING_WRITERS: readonly UserRole[] = ["SuperAdmin", "Admin"];

/**
 * What each staff role may do, in one place. The API enforces it on every route (`@Can`) and the
 * web app reads it to decide which buttons to show, so the two can't drift apart.
 *
 * A resource lists only the actions that exist for staff: there is no `account.write` because
 * accounts are created by a tenant's own app through the SDK. An action nobody lists is denied, and
 * so is a role that is missing from a list.
 */
export const PERMISSIONS = {
  tenant: { read: ANY_STAFF, write: BILLING_WRITERS },
  account: { read: ANY_STAFF },
  feature: { read: ANY_STAFF, write: BILLING_WRITERS },
  flexprice: { read: ANY_STAFF, write: BILLING_WRITERS },
  plan: { read: ANY_STAFF, write: BILLING_WRITERS },
  user: { read: ANY_STAFF, manage: ["SuperAdmin"] },
} as const satisfies Record<string, Record<string, readonly UserRole[]>>;

export type Resource = keyof typeof PERMISSIONS;
export type Action<R extends Resource> = keyof (typeof PERMISSIONS)[R] & string;

/** The part of a signed-in user that decides access. Both the database row and the API response fit. */
export interface Actor {
  role: UserRole;
  status: UserStatus;
}

/** True for a signed-in, active user whose role is listed for the action. A guest (null) can't. */
export function can<R extends Resource>(
  actor: Actor | null,
  resource: R,
  action: Action<R>
): boolean {
  if (actor === null || actor.status !== "Active") return false;
  // Widened on purpose: the generic pair is checked by the signature, the lookup is by name.
  const table: Record<string, Record<string, readonly UserRole[]>> = PERMISSIONS;
  return table[resource]?.[action]?.includes(actor.role) ?? false;
}
