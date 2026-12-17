import { RESET_PERIODS, type ResetPeriod } from "@/database/types/plan-feature.table.js";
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
      "a billing cycle quota (the plan's period)",
      "quota",
      { ...quota, reset_period: "billing_cycle" },
      metered(),
    ],
    [
      "a capacity",
      "capacity",
      capacity,
      { feature_type: "static", is_enabled: true, static_value: "5" },
    ],
  ] as const)("maps %s", (_name, type, terms, body) => {
    expect(toFlexpriceEntitlement(type, terms, "MONTHLY")).toEqual(body);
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

// Flexprice's derived grants reset once per billing period whatever usage_reset_period says, so a
// quota is supported only when its reset matches the plan's billing period.
describe("quota reset period against the plan's billing period", () => {
  const MATCHES = { day: "DAILY", week: "WEEKLY", month: "MONTHLY", year: "ANNUAL" } as const;
  const PLAN_PERIODS = ["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "HALF_YEARLY", "ANNUAL"];
  const cases = RESET_PERIODS.flatMap((reset) => PLAN_PERIODS.map((period) => [reset, period]));

  it.each(cases)("%s on a %s plan", (reset, period) => {
    const map = () =>
      toFlexpriceEntitlement("quota", { ...quota, reset_period: reset as ResetPeriod }, period);
    const supported =
      reset === "billing_cycle" || MATCHES[reset as keyof typeof MATCHES] === period;
    if (supported) {
      expect(map()).toEqual(metered({ usage_reset_period: period }));
    } else {
      expect(map).toThrow(
        new UnsupportedMappingError(`unsupported reset period: ${reset} on a ${period} plan`)
      );
    }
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
