import { Policy } from "@nestjs/authorization";

import { type Action, can, type Resource } from "@lofibill/contract/staff";

import type { UserPublic } from "@/database/types/user.table.js";

// The rules are in `PERMISSIONS` (`@lofibill/contract/staff`), shared with the web app. A policy
// class only exposes one resource's actions to `@Can`, which checks the ability names at compile
// time: `@Can(AccountPolicy, "write")` doesn't build because accounts have no staff write.
const check =
  <R extends Resource>(resource: R) =>
  (user: UserPublic | null, action: Action<R>) =>
    can(user, resource, action);

const tenant = check("tenant");
const account = check("account");
const feature = check("feature");
const flexprice = check("flexprice");
const plan = check("plan");
const user = check("user");

@Policy()
export class TenantPolicy {
  read(u: UserPublic | null): boolean {
    return tenant(u, "read");
  }
  write(u: UserPublic | null): boolean {
    return tenant(u, "write");
  }
}

@Policy()
export class AccountPolicy {
  read(u: UserPublic | null): boolean {
    return account(u, "read");
  }
}

@Policy()
export class FeaturePolicy {
  read(u: UserPublic | null): boolean {
    return feature(u, "read");
  }
  write(u: UserPublic | null): boolean {
    return feature(u, "write");
  }
}

@Policy()
export class FlexpricePolicy {
  read(u: UserPublic | null): boolean {
    return flexprice(u, "read");
  }
  write(u: UserPublic | null): boolean {
    return flexprice(u, "write");
  }
}

@Policy()
export class PlanPolicy {
  read(u: UserPublic | null): boolean {
    return plan(u, "read");
  }
  write(u: UserPublic | null): boolean {
    return plan(u, "write");
  }
}

/** Staff accounts (the `user` module), not tenants' customer accounts. */
@Policy()
export class UserPolicy {
  read(u: UserPublic | null): boolean {
    return user(u, "read");
  }
  manage(u: UserPublic | null): boolean {
    return user(u, "manage");
  }
}
