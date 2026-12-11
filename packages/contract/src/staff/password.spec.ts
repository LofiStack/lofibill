import { describe, expect, it } from "vitest";

import { containsEmailName, isCommonPassword, passwordSchema } from "./password.js";

describe("passwordSchema", () => {
  it("accepts a password that meets every rule", () => {
    expect(passwordSchema.safeParse("Tr0ub4dor&3x").success).toBe(true);
    expect(passwordSchema.safeParse("Aa!aaaaa").success).toBe(true); // exactly 8
  });

  it.each([
    ["too short", "Aa!aaaa"],
    ["too long", `Aa!${"a".repeat(126)}`],
    ["no lowercase", "ABCDEFG!1"],
    ["no uppercase", "abcdefg!1"],
    ["no special character", "Abcdefgh12"],
    ["a space is not a special character", "Abcdefg 12"],
  ])("rejects a password that is %s", (_name, password) => {
    expect(passwordSchema.safeParse(password).success).toBe(false);
  });

  it.each(["Password1!", "P@ssw0rd2024!", "Qwerty123!", "Welcome#1", "ChangeMe123!"])(
    "rejects the common password %s",
    (password) => {
      expect(passwordSchema.safeParse(password).error?.issues.map((i) => i.message)).toContain(
        "This password is too common"
      );
    }
  );
});

describe("isCommonPassword", () => {
  it("ignores case, surrounding digits and symbols, and look-alikes", () => {
    expect(isCommonPassword("PASSWORD")).toBe(true);
    expect(isCommonPassword("123password!!")).toBe(true);
    expect(isCommonPassword("P@55w0rd")).toBe(true);
  });

  it("lets a word that merely contains a common word through", () => {
    expect(isCommonPassword("Correct-Horse-Battery")).toBe(false);
    expect(isCommonPassword("mypasswordmanager!A")).toBe(false);
  });
});

describe("containsEmailName", () => {
  it("matches the part before the @, ignoring case", () => {
    expect(containsEmailName("xxADAxLovelacexx", "ada.lovelace@example.com")).toBe(false);
    expect(containsEmailName("xxAda.LovelaceXX", "ada.lovelace@example.com")).toBe(true);
  });

  it("ignores names shorter than three characters", () => {
    expect(containsEmailName("Xxabxx!1", "ab@example.com")).toBe(false);
  });
});
