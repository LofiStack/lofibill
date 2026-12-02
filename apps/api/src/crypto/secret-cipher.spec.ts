import type { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";

import { SecretCipher } from "./secret-cipher.js";

const cipherWithKey = (byte: number) =>
  new SecretCipher({
    get: () => Buffer.alloc(32, byte).toString("base64"),
  } as unknown as ConfigService<Env, true>);

describe("SecretCipher", () => {
  const cipher = cipherWithKey(1);

  it("round-trips a secret, including non-ASCII and empty values", () => {
    for (const secret of ["s3cr3t-value", "pässwörd ✓", ""]) {
      expect(cipher.decrypt(cipher.encrypt(secret))).toBe(secret);
    }
  });

  it("stores a versioned value that does not contain the plaintext", () => {
    const stored = cipher.encrypt("super-secret");

    expect(stored).toMatch(/^v1:[\w-]+:[\w-]+:[\w-]*$/);
    expect(stored).not.toContain("super-secret");
  });

  it("uses a fresh IV, so the same secret encrypts differently each time", () => {
    expect(cipher.encrypt("same")).not.toBe(cipher.encrypt("same"));
  });

  it("refuses to decrypt with a different key", () => {
    expect(() => cipherWithKey(2).decrypt(cipher.encrypt("secret"))).toThrow();
  });

  it("refuses a tampered ciphertext", () => {
    const [version, iv, tag, ciphertext] = cipher.encrypt("secret").split(":");
    const flipped = Buffer.from(ciphertext ?? "", "base64url");
    flipped[0] = (flipped[0] ?? 0) ^ 1;

    expect(() =>
      cipher.decrypt([version, iv, tag, flipped.toString("base64url")].join(":"))
    ).toThrow();
  });

  it.each(["", "plain", "v2:a:b:c", "v1:a:b", "v1:a:b:c:d"])("refuses %j", (value) => {
    expect(() => cipher.decrypt(value)).toThrow("Unrecognised encrypted value");
  });
});
