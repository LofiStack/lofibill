import type { FlexpriceEntitlementBody } from "@/modules/flexprice/flexprice.client.js";
import { UnsupportedMappingError } from "@/modules/flexprice/syncer.js";

import { entitlementFingerprint, toFlexpriceEntitlement } from "./entitlement.js";

const flag = {
  is_enabled: true,
  limit_value: null,
  reset_period: "none",
  enforcement: null,
} as const;
const quota = {
  is_enabled: true,
  limit_value: 1000,
  reset_period: "month",
  enforcement: "hard",
} as const;
const capacity = {
  is_enabled: true,
  limit_value: 5,
  reset_period: "none",
  enforcement: "hard",
} as const;

const metered = (overrides: Record<string, unknown> = {}): FlexpriceEntitlementBody => ({
  feature_type: "metered",
  is_enabled: true,
  usage_limit: 1000,
  usage_reset_period: "MONTHLY",
  is_soft_limit: false,
  ...overrides,
});

describe("toFlexpriceEntitlement", () => {
  it.each([
    ["a flag", "flag", flag, { feature_type: "boolean", is_enabled: true }],
    ["a hard quota", "quota", quota, metered()],
    ["a soft quota", "quota", { ...quota, enforcement: "soft" }, metered({ is_soft_limit: true })],
    [
      "an unlimited quota",
      "quota",
      { ...quota, limit_value: null },
      metered({ usage_limit: null }),
    ],
    [
      "a daily quota",
      "quota",
      { ...quota, reset_period: "day" },
      metered({ usage_reset_period: "DAILY" }),
    ],
    [
      "a weekly quota",
      "quota",
      { ...quota, reset_period: "week" },
      metered({ usage_reset_period: "WEEKLY" }),
    ],
    [
      "a yearly quota",
      "quota",
      { ...quota, reset_period: "year" },
      metered({ usage_reset_period: "ANNUAL" }),
    ],
    [
      "a billing cycle quota (the plan's period)",
      "quota",
      { ...quota, reset_period: "billing_cycle" },
      metered({ usage_reset_period: "QUARTERLY" }),
    ],
    [
      "a capacity",
      "capacity",
      capacity,
      { feature_type: "static", is_enabled: true, static_value: "5" },
    ],
  ] as const)("maps %s", (_name, type, terms, body) => {
    expect(toFlexpriceEntitlement(type, terms, "QUARTERLY")).toEqual(body);
  });

  it.each([
    ["flag", flag],
    ["quota", quota],
    ["capacity", capacity],
  ] as const)("a disabled %s is not granted", (type, terms) => {
    expect(
      toFlexpriceEntitlement(type, { ...terms, is_enabled: false }, "MONTHLY")
    ).toBeUndefined();
  });

  it.each([
    [
      "a quota that never resets",
      "quota",
      { ...quota, reset_period: "none" },
      "unsupported reset period: none",
    ],
    // Flexprice's static_value is a required, non-empty string with no unlimited form.
    [
      "an unlimited capacity",
      "capacity",
      { ...capacity, limit_value: null },
      "unsupported unlimited capacity",
    ],
  ] as const)("rejects %s", (_name, type, terms, message) => {
    expect(() => toFlexpriceEntitlement(type, terms, "MONTHLY")).toThrow(
      new UnsupportedMappingError(message)
    );
  });
});

describe("entitlementFingerprint", () => {
  it("changes with the body and only with it", () => {
    expect(entitlementFingerprint(metered())).toBe(entitlementFingerprint(metered()));
    expect(entitlementFingerprint(metered())).not.toBe(
      entitlementFingerprint(metered({ usage_limit: 2000 }))
    );
  });
});
