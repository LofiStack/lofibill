import { Policy } from "@nestjs/authorization";

import { type Action, can, type Resource } from "@lofibill/contract/staff";

import type { Principal } from "@/modules/auth/auth.types.js";

// The rules are in `PERMISSIONS` (`@lofibill/contract/staff`), shared with the web app. A policy
// class only exposes one resource's actions to `@Can`, which checks the ability names at compile
// time: `@Can(AccountPolicy, "write")` doesn't build because accounts have no staff write.
const check =
  <R extends Resource>(resource: R) =>
  (principal: Principal | null, action: Action<R>) =>
    // These are staff permissions: an API key counts as a guest, so it is denied everything.
    can(principal && "kind" in principal ? null : principal, resource, action);

const tenant = check("tenant");
const account = check("account");
const feature = check("feature");
const flexprice = check("flexprice");
const plan = check("plan");
const user = check("user");

@Policy()
export class TenantPolicy {
  read(u: Principal | null): boolean {
    return tenant(u, "read");
  }
  write(u: Principal | null): boolean {
    return tenant(u, "write");
  }
}

@Policy()
export class AccountPolicy {
  read(u: Principal | null): boolean {
    return account(u, "read");
  }
}

@Policy()
export class FeaturePolicy {
  read(u: Principal | null): boolean {
    return feature(u, "read");
  }
  write(u: Principal | null): boolean {
    return feature(u, "write");
  }
}

@Policy()
export class FlexpricePolicy {
  read(u: Principal | null): boolean {
    return flexprice(u, "read");
  }
  write(u: Principal | null): boolean {
    return flexprice(u, "write");
  }
}

@Policy()
export class PlanPolicy {
  read(u: Principal | null): boolean {
    return plan(u, "read");
  }
  write(u: Principal | null): boolean {
    return plan(u, "write");
  }
}

/** Staff accounts (the `user` module), not tenants' customer accounts. */
@Policy()
export class UserPolicy {
  read(u: Principal | null): boolean {
    return user(u, "read");
  }
  manage(u: Principal | null): boolean {
    return user(u, "manage");
  }
}
