import {
  fingerprintBillingPeriod,
  priceFingerprint,
  toBillingPeriod,
  toFlexpriceAmount,
} from "./price.js";

describe("toFlexpriceAmount", () => {
  it.each([
    [2900, "USD", "29.00"],
    [100, "USD", "1.00"],
    [0, "USD", "0.00"],
    [5, "USD", "0.05"],
    [500, "JPY", "500"],
    [0, "JPY", "0"],
    [1500, "KWD", "1.500"],
    [1, "KWD", "0.001"],
    [123456789012, "USD", "1234567890.12"],
  ] as const)("%i %s is %s", (amount, currency, expected) => {
    expect(toFlexpriceAmount(amount, currency)).toBe(expected);
  });

  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])("rejects %d", (amount) => {
    expect(() => toFlexpriceAmount(amount, "USD")).toThrow();
  });
});

describe("toBillingPeriod", () => {
  it.each([
    ["day", 1, "DAILY"],
    ["week", 1, "WEEKLY"],
    ["month", 1, "MONTHLY"],
    ["month", 3, "QUARTERLY"],
    ["month", 6, "HALF_YEARLY"],
    ["month", 12, "ANNUAL"],
    ["year", 1, "ANNUAL"],
  ] as const)("%s %i is %s", (interval, count, expected) => {
    expect(toBillingPeriod(interval, count)).toBe(expected);
  });

  it.each([
    ["week", 2],
    ["month", 2],
    ["day", 3],
    ["year", 2],
  ] as const)("%s %i is unsupported", (interval, count) => {
    expect(toBillingPeriod(interval, count)).toBeUndefined();
  });
});

describe("priceFingerprint", () => {
  const plan = {
    amount: 2900,
    currency: "USD",
    billing_interval: "month",
    interval_count: 1,
    trial_days: 0,
  } as const;

  it("is stable for the same terms and changes with each one", () => {
    const base = priceFingerprint(plan);
    expect(priceFingerprint({ ...plan })).toBe(base);
    for (const change of [
      { amount: 3000 },
      { currency: "EUR" },
      { billing_interval: "year" },
      { interval_count: 3 },
      { trial_days: 14 },
    ] as const) {
      expect(priceFingerprint({ ...plan, ...change })).not.toBe(base);
    }
  });
});

describe("fingerprintBillingPeriod", () => {
  const terms = { amount: 2900, currency: "USD", trial_days: 14 };

  it.each([
    ["month", 1, "MONTHLY"],
    ["month", 3, "QUARTERLY"],
    ["year", 1, "ANNUAL"],
  ] as const)(
    "reads %s x%i back from a fingerprint",
    (billing_interval, interval_count, period) => {
      const fingerprint = priceFingerprint({ ...terms, billing_interval, interval_count });
      expect(fingerprintBillingPeriod(fingerprint)).toBe(period);
    }
  );

  it("is undefined for a string that isn't a fingerprint", () => {
    expect(fingerprintBillingPeriod("old")).toBeUndefined();
  });
});
