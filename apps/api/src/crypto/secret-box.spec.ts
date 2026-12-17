import { randomBytes } from "node:crypto";

import { decryptSecret, encryptSecret } from "./secret-box.js";

const key = randomBytes(32);

describe("secret-box", () => {
  it("round-trips a value", () => {
    expect(decryptSecret(encryptSecret("fp_secret", key), key)).toBe("fp_secret");
  });

  it("produces a different token each time for the same input", () => {
    expect(encryptSecret("fp_secret", key)).not.toBe(encryptSecret("fp_secret", key));
  });

  it("throws on a tampered token", () => {
    const [v, iv, tag, data] = encryptSecret("fp_secret", key).split(".");
    const flipped = Buffer.from(data ?? "", "base64url");
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect(() =>
      decryptSecret([v, iv, tag, flipped.toString("base64url")].join("."), key)
    ).toThrow();
  });

  it("throws with the wrong key", () => {
    expect(() => decryptSecret(encryptSecret("fp_secret", key), randomBytes(32))).toThrow();
  });

  it("round-trips an empty string", () => {
    expect(decryptSecret(encryptSecret("", key), key)).toBe("");
  });

  it("throws on a flipped tag byte", () => {
    const [v, iv, tag, data] = encryptSecret("fp_secret", key).split(".");
    const t = Buffer.from(tag ?? "", "base64url");
    t[0] = (t[0] ?? 0) ^ 1;
    expect(() => decryptSecret([v, iv, t.toString("base64url"), data].join("."), key)).toThrow();
  });

  it("throws on a truncated tag", () => {
    const [v, iv, tag, data] = encryptSecret("fp_secret", key).split(".");
    const t = Buffer.from(tag ?? "", "base64url")
      .subarray(0, 4)
      .toString("base64url");
    expect(() => decryptSecret([v, iv, t, data].join("."), key)).toThrow("Malformed");
  });

  it("throws on an IV that is not 12 bytes", () => {
    const [v, iv, tag, data] = encryptSecret("fp_secret", key).split(".");
    const short = Buffer.from(iv ?? "", "base64url")
      .subarray(0, 8)
      .toString("base64url");
    expect(() => decryptSecret([v, short, tag, data].join("."), key)).toThrow("Malformed");
  });

  it.each([
    ["wrong version", (p: string[]) => ["v2", ...p.slice(1)].join(".")],
    ["missing part", (p: string[]) => p.slice(0, 3).join(".")],
    ["extra part", (p: string[]) => [...p, "x"].join(".")],
  ])("throws on a malformed token (%s)", (_name, mutate) => {
    const parts = encryptSecret("fp_secret", key).split(".");
    expect(() => decryptSecret(mutate(parts), key)).toThrow("Malformed");
  });
});
