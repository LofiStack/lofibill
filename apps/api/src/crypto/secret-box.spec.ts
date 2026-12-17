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
});
