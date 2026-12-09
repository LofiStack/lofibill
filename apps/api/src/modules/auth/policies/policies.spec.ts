import type { UserPublic, UserRole } from "@/database/types/user.table.js";

import { BillingPolicy } from "./billing.policy.js";
import { UserPolicy } from "./user.policy.js";

const as = (role: UserRole, status: UserPublic["status"] = "Active") =>
  ({ id: "u1", role, status }) as UserPublic;

describe("UserPolicy", () => {
  const policy = new UserPolicy();

  it.each([
    ["SuperAdmin", true, true],
    ["Admin", true, false],
    ["Viewer", true, false],
  ] as const)("%s: read=%s manage=%s", (role, read, manage) => {
    expect(policy.read(as(role))).toBe(read);
    expect(policy.manage(as(role))).toBe(manage);
  });

  it("denies a guest and a suspended user", () => {
    expect([policy.read(null), policy.manage(null)]).toEqual([false, false]);
    expect(policy.read(as("SuperAdmin", "Suspended"))).toBe(false);
  });
});

describe("BillingPolicy", () => {
  const policy = new BillingPolicy();

  it.each([
    ["SuperAdmin", true, true],
    ["Admin", true, true],
    ["Viewer", true, false],
  ] as const)("%s: read=%s write=%s", (role, read, write) => {
    expect(policy.read(as(role))).toBe(read);
    expect(policy.write(as(role))).toBe(write);
  });

  it("denies a guest and a suspended user", () => {
    expect([policy.read(null), policy.write(null)]).toEqual([false, false]);
    expect(policy.write(as("Admin", "Suspended"))).toBe(false);
  });
});
