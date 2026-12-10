import {
  createPlanSchema,
  entitlementTermsSchema,
  listPlansQuerySchema,
  updatePlanSchema,
} from "./plan.dto.js";

const FEATURE = "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e";
const valid = {
  code: "pro-monthly",
  name: "Pro",
  currency: "USD",
  amount: 2900,
  billing_interval: "month",
};

describe("createPlanSchema", () => {
  it("fills in the defaults", () => {
    expect(createPlanSchema.parse(valid)).toEqual({
      ...valid,
      interval_count: 1,
      trial_days: 0,
      features: [],
    });
  });

  it("uppercases the currency", () => {
    expect(createPlanSchema.parse({ ...valid, currency: " usd " }).currency).toBe("USD");
  });

  it("accepts a free plan and the largest integer amount", () => {
    expect(createPlanSchema.safeParse({ ...valid, amount: 0 }).success).toBe(true);
    expect(createPlanSchema.safeParse({ ...valid, amount: 2_147_483_647 }).success).toBe(true);
  });

  it("fills in each entitlement's defaults", () => {
    const plan = createPlanSchema.parse({ ...valid, features: [{ feature_id: FEATURE }] });
    expect(plan.features).toEqual([
      {
        feature_id: FEATURE,
        is_enabled: true,
        limit_value: null,
        reset_period: "none",
        enforcement: null,
      },
    ]);
  });

  it.each([
    ["an unknown currency", { currency: "ABC" }],
    ["a withdrawn currency", { currency: "BGN" }],
    ["a non-currency code", { currency: "XXX" }],
    ["an amount over the integer maximum", { amount: 2_147_483_648 }],
    ["a negative amount", { amount: -1 }],
    ["a fractional amount", { amount: 29.99 }],
    ["an amount as a string", { amount: "2900" }],
    ["an uppercase code", { code: "Pro" }],
    ["a code with a trailing dash", { code: "pro-" }],
    ["a code over 64 characters", { code: "a".repeat(65) }],
    ["an unknown interval", { billing_interval: "quarter" }],
    ["an interval_count of 0", { interval_count: 0 }],
    ["an interval_count over 36", { interval_count: 37 }],
    ["trial_days over 365", { trial_days: 366 }],
    ["an empty name", { name: " " }],
    ["an unknown field", { status: "Archived" }],
    ["the same feature twice", { features: [{ feature_id: FEATURE }, { feature_id: FEATURE }] }],
  ])("rejects %s", (_name, overrides) => {
    expect(createPlanSchema.safeParse({ ...valid, ...overrides }).success).toBe(false);
  });
});

describe("updatePlanSchema", () => {
  it("accepts a partial update, and null to clear the description", () => {
    expect(updatePlanSchema.parse({ amount: 3900, description: null })).toEqual({
      amount: 3900,
      description: null,
    });
  });

  it.each([{}, { code: "new" }, { currency: "EUR" }, { amount: -1 }])("rejects %j", (body) => {
    expect(updatePlanSchema.safeParse(body).success).toBe(false);
  });
});

describe("entitlementTermsSchema", () => {
  it("accepts a quota", () => {
    expect(
      entitlementTermsSchema.parse({
        limit_value: 100_000,
        reset_period: "month",
        enforcement: "soft",
      })
    ).toEqual({
      is_enabled: true,
      limit_value: 100_000,
      reset_period: "month",
      enforcement: "soft",
    });
  });

  it.each([
    { limit_value: -1 },
    { limit_value: 1.5 },
    { limit_value: Number.MAX_SAFE_INTEGER + 1 },
    { reset_period: "hour" },
    { enforcement: "strict" },
    { feature_id: FEATURE },
  ])("rejects %j", (body) => {
    expect(entitlementTermsSchema.safeParse(body).success).toBe(false);
  });
});

describe("listPlansQuerySchema", () => {
  it("defaults to the first page of active plans", () => {
    expect(listPlansQuerySchema.parse({})).toEqual({ limit: 20, status: "Active" });
  });

  it("uppercases the currency filter", () => {
    expect(listPlansQuerySchema.parse({ currency: "eur" }).currency).toBe("EUR");
  });

  it.each([{ limit: "0" }, { status: "Deleted" }, { currency: "ABC" }, { cursor: "x" }])(
    "rejects %j",
    (query) => {
      expect(listPlansQuerySchema.safeParse(query).success).toBe(false);
    }
  );
});
