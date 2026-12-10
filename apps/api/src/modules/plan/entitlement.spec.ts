import type { FeatureType } from "@/database/types/feature.table.js";

import {
  type Entitlement,
  type EntitlementTerms,
  evaluateEntitlement,
  validateEntitlementTerms,
} from "./entitlement.js";

const quota = (overrides: Partial<Entitlement> = {}): Entitlement => ({
  feature_type: "quota",
  is_enabled: true,
  limit_value: 100,
  reset_period: "month",
  enforcement: "hard",
  ...overrides,
});

describe("evaluateEntitlement", () => {
  it.each<
    [string, Entitlement | undefined, number, number, ReturnType<typeof evaluateEntitlement>]
  >([
    ["no entitlement row", undefined, 0, 1, { allowed: false, reason: "not_included" }],
    [
      "a disabled entitlement",
      quota({ is_enabled: false }),
      0,
      1,
      { allowed: false, reason: "disabled" },
    ],
    [
      "a disabled flag",
      { ...quota({ is_enabled: false }), feature_type: "flag", limit_value: null },
      0,
      0,
      { allowed: false, reason: "disabled" },
    ],
    [
      "a flag",
      {
        feature_type: "flag",
        is_enabled: true,
        limit_value: null,
        reset_period: "none",
        enforcement: null,
      },
      0,
      0,
      { allowed: true, remaining: null, overage: 0 },
    ],
    [
      "an unlimited quota",
      quota({ limit_value: null }),
      1_000_000,
      5,
      { allowed: true, remaining: null, overage: 0 },
    ],
    ["under the limit", quota(), 10, 5, { allowed: true, remaining: 85, overage: 0 }],
    ["exactly at the limit", quota(), 99, 1, { allowed: true, remaining: 0, overage: 0 }],
    ["one past a hard limit", quota(), 100, 1, { allowed: false, reason: "limit_reached" }],
    [
      "already past a hard limit, asking for nothing",
      quota(),
      101,
      0,
      { allowed: false, reason: "limit_reached" },
    ],
    [
      "past a soft limit",
      quota({ enforcement: "soft" }),
      98,
      5,
      { allowed: true, remaining: 0, overage: 3 },
    ],
    [
      "a hard limit of 0",
      quota({ limit_value: 0 }),
      0,
      1,
      { allowed: false, reason: "limit_reached" },
    ],
    [
      "a limit of 0, asking for nothing",
      quota({ limit_value: 0 }),
      0,
      0,
      { allowed: true, remaining: 0, overage: 0 },
    ],
    [
      "a soft limit of 0",
      quota({ limit_value: 0, enforcement: "soft" }),
      0,
      2,
      { allowed: true, remaining: 0, overage: 2 },
    ],
    [
      "a capacity at its cap",
      quota({ feature_type: "capacity", reset_period: "none", limit_value: 5 }),
      5,
      1,
      { allowed: false, reason: "limit_reached" },
    ],
    [
      "a capacity below its cap",
      quota({ feature_type: "capacity", reset_period: "none", limit_value: 5 }),
      3,
      1,
      { allowed: true, remaining: 1, overage: 0 },
    ],
  ])("%s", (_name, entitlement, used, requested, expected) => {
    expect(evaluateEntitlement(entitlement, { used, requested })).toEqual(expected);
  });

  it.each([
    { used: -1, requested: 1 },
    { used: 0, requested: -1 },
    { used: 1.5, requested: 1 },
    { used: 0, requested: Number.NaN },
  ])("throws for invalid usage %j", (usage) => {
    expect(() => evaluateEntitlement(quota(), usage)).toThrow(RangeError);
  });
});

describe("validateEntitlementTerms", () => {
  const terms = (overrides: Partial<EntitlementTerms>): EntitlementTerms => ({
    limit_value: null,
    reset_period: "none",
    enforcement: null,
    ...overrides,
  });

  it.each<[FeatureType, EntitlementTerms]>([
    ["flag", terms({})],
    ["quota", terms({ limit_value: 100, reset_period: "month", enforcement: "hard" })],
    ["quota", terms({ limit_value: null, reset_period: "billing_cycle", enforcement: "soft" })],
    ["quota", terms({ limit_value: 0, reset_period: "day", enforcement: "hard" })],
    ["capacity", terms({ limit_value: 5, enforcement: "hard" })],
    ["capacity", terms({ limit_value: null, enforcement: "soft" })],
  ])("accepts a %s with %j", (type, value) => {
    expect(validateEntitlementTerms(type, value)).toEqual([]);
  });

  it.each<[FeatureType, EntitlementTerms, string]>([
    ["flag", terms({ limit_value: 10 }), "limit_value"],
    ["flag", terms({ reset_period: "month" }), "reset_period"],
    ["flag", terms({ enforcement: "hard" }), "enforcement"],
    [
      "quota",
      terms({ limit_value: 100, reset_period: "none", enforcement: "hard" }),
      "reset_period",
    ],
    ["quota", terms({ limit_value: 100, reset_period: "month" }), "enforcement"],
    [
      "capacity",
      terms({ limit_value: 5, reset_period: "month", enforcement: "hard" }),
      "reset_period",
    ],
    ["capacity", terms({ limit_value: 5 }), "enforcement"],
  ])("rejects a %s with %j (%s)", (type, value, field) => {
    const problems = validateEntitlementTerms(type, value);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(field);
  });

  it("reports every problem of a flag at once", () => {
    expect(
      validateEntitlementTerms(
        "flag",
        terms({ limit_value: 1, reset_period: "day", enforcement: "soft" })
      )
    ).toHaveLength(3);
  });
});
