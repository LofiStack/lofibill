import { types } from "pg";

import { parseInt8, typeParsers } from "./type-parsers.js";

describe("parseInt8", () => {
  it.each([
    ["0", 0],
    ["100000", 100_000],
    ["-5", -5],
    [String(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER],
  ])("parses %s as a number", (value, expected) => {
    expect(parseInt8(value)).toBe(expected);
  });

  it("throws instead of losing precision past 2^53", () => {
    expect(() => parseInt8("9007199254740993")).toThrow(RangeError);
  });
});

describe("typeParsers", () => {
  it("uses parseInt8 for int8 and pg's defaults for everything else", () => {
    expect(typeParsers.getTypeParser(types.builtins.INT8, "text")).toBe(parseInt8);
    expect(typeParsers.getTypeParser(types.builtins.INT4, "text")).toBe(
      types.getTypeParser(types.builtins.INT4, "text")
    );
  });
});
