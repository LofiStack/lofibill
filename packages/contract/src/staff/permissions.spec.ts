import { describe, expect, it } from "vitest";

import { USER_ROLES } from "../common/index.js";
import { type Actor, can, PERMISSIONS } from "./permissions.js";

const as = (role: Actor["role"], status: Actor["status"] = "Active"): Actor => ({ role, status });

describe("can", () => {
  it.each([
    ["tenant", "read", ["SuperAdmin", "Admin", "Viewer"]],
    ["tenant", "write", ["SuperAdmin", "Admin"]],
    ["account", "read", ["SuperAdmin", "Admin", "Viewer"]],
    ["feature", "read", ["SuperAdmin", "Admin", "Viewer"]],
    ["feature", "write", ["SuperAdmin", "Admin"]],
    ["flexprice", "read", ["SuperAdmin", "Admin", "Viewer"]],
    ["flexprice", "write", ["SuperAdmin", "Admin"]],
    ["plan", "read", ["SuperAdmin", "Admin", "Viewer"]],
    ["plan", "write", ["SuperAdmin", "Admin"]],
    ["user", "read", ["SuperAdmin", "Admin", "Viewer"]],
    ["user", "manage", ["SuperAdmin"]],
  ] as const)("%s.%s is allowed for exactly %j", (resource, action, allowed) => {
    // biome-ignore lint/suspicious/noExplicitAny: the table drives resource and action pairs.
    const check = (role: Actor["role"]) => can(as(role), resource as any, action as any);
    for (const role of USER_ROLES)
      expect(check(role)).toBe((allowed as readonly string[]).includes(role));
  });

  it("denies a guest and a suspended user everything", () => {
    for (const [resource, actions] of Object.entries(PERMISSIONS)) {
      for (const action of Object.keys(actions)) {
        // biome-ignore lint/suspicious/noExplicitAny: iterating the table's own keys.
        expect(can(null, resource as any, action as any)).toBe(false);
        // biome-ignore lint/suspicious/noExplicitAny: iterating the table's own keys.
        expect(can(as("SuperAdmin", "Suspended"), resource as any, action as any)).toBe(false);
      }
    }
  });

  it("has no staff write on accounts", () => {
    expect(Object.keys(PERMISSIONS.account)).toEqual(["read"]);
  });
});
