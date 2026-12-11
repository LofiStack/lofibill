import { describe, expect, it } from "vitest";

import { CURRENCY_EXPONENTS, type CurrencyCode, isCurrencyCode } from "./currencies.js";

describe("currencies", () => {
  it.each<[CurrencyCode, number]>([
    ["USD", 2],
    ["EUR", 2],
    ["JPY", 0],
    ["KRW", 0],
    ["KWD", 3],
    ["IQD", 3], // CLDR (Intl) says 0
  ])("%s has exponent %i", (code, exponent) => {
    expect(CURRENCY_EXPONENTS[code]).toBe(exponent);
  });

  it.each(["USD", "XOF"])("knows %s", (code) => {
    expect(isCurrencyCode(code)).toBe(true);
  });

  it.each(["usd", "XXX", "XAU", "BGN", "ABC", "toString", "constructor"])("rejects %s", (code) => {
    expect(isCurrencyCode(code)).toBe(false);
  });

  it("holds only three-letter uppercase codes", () => {
    for (const code of Object.keys(CURRENCY_EXPONENTS)) expect(code).toMatch(/^[A-Z]{3}$/);
  });
});
