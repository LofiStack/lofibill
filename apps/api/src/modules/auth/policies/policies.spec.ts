import { type Action, can, PERMISSIONS, type Resource } from "@lofibill/contract/staff";

import type { UserPublic, UserRole } from "@/database/types/user.table.js";
import type { Principal } from "@/modules/auth/auth.types.js";

import {
  AccountPolicy,
  FeaturePolicy,
  FlexpricePolicy,
  PlanPolicy,
  TenantPolicy,
  UserPolicy,
} from "./policies.js";

const as = (role: UserRole, status: UserPublic["status"] = "Active") =>
  ({ id: "u1", role, status }) as UserPublic;

type Ability = (user: Principal | null) => boolean;

// The rules themselves are tested with the matrix in the contract. This checks that each policy
// answers what the matrix says and exposes exactly the matrix's actions.
const policies = {
  tenant: new TenantPolicy(),
  account: new AccountPolicy(),
  feature: new FeaturePolicy(),
  flexprice: new FlexpricePolicy(),
  plan: new PlanPolicy(),
  user: new UserPolicy(),
} satisfies Record<Resource, object>;

describe.each(Object.keys(policies) as Resource[])("%s policy", (resource) => {
  const policy = policies[resource] as unknown as Record<string, Ability>;
  const actions = Object.keys(PERMISSIONS[resource]) as Action<typeof resource>[];

  it("exposes exactly the actions in the matrix", () => {
    expect(Object.getOwnPropertyNames(Object.getPrototypeOf(policy)).sort()).toEqual(
      ["constructor", ...actions].sort()
    );
  });

  it.each(actions)(
    "%s follows the matrix for every role, a guest and a suspended user",
    (action) => {
      for (const role of ["SuperAdmin", "Admin", "Viewer"] as const) {
        expect(policy[action]?.(as(role))).toBe(can(as(role), resource, action));
      }
      expect(policy[action]?.(null)).toBe(false);
      expect(policy[action]?.(as("SuperAdmin", "Suspended"))).toBe(false);
    }
  );

  it.each(actions)("denies an API key principal everything (%s)", (action) => {
    expect(policy[action]?.({ kind: "api_key", tenantId: "t" })).toBe(false);
  });
});

describe("flexprice policy", () => {
  const policy = new FlexpricePolicy();

  it("SuperAdmin and Admin write, every staff role reads", () => {
    expect(policy.write(as("SuperAdmin"))).toBe(true);
    expect(policy.write(as("Admin"))).toBe(true);
    expect(policy.write(as("Viewer"))).toBe(false);
    for (const role of ["SuperAdmin", "Admin", "Viewer"] as const)
      expect(policy.read(as(role))).toBe(true);
  });
});
