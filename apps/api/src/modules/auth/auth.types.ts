import type { UserPublic } from "@/database/types/user.table.js";

/** A tenant's own server, signed in with its API key. */
export type TenantPrincipal = { kind: "api_key"; tenantId: string };

/** Whoever a request is signed in as: a staff user (the plain row) or a tenant. */
export type Principal = UserPublic | TenantPrincipal;

// Tells @nestjs/authentication what a signed-in user is: `@CurrentUser()`, `AuthenticationContext`
// and the providers follow it.
declare module "@nestjs/authentication" {
  interface AuthenticationTypes {
    user: Principal;
  }
}
