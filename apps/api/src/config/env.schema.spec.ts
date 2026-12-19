import { envSchema } from "./env.schema.js";

const valid = {
  DATABASE_URL: "postgresql://billing:billing@localhost:5432/billing",
  REDIS_URL: "redis://localhost:6379",
};

describe("envSchema", () => {
  it("applies defaults and coerces PORT", () => {
    expect(envSchema.parse(valid)).toMatchObject({ NODE_ENV: "development", PORT: 5000 });
    expect(envSchema.parse({ ...valid, PORT: "4000" }).PORT).toBe(4000);
  });

  it("rejects missing or malformed values", () => {
    expect(envSchema.safeParse({ REDIS_URL: valid.REDIS_URL }).success).toBe(false);
    expect(envSchema.safeParse({ ...valid, DATABASE_URL: "mysql://x/y" }).success).toBe(false);
    expect(envSchema.safeParse({ ...valid, PORT: "abc" }).success).toBe(false);
  });
});

describe("envSchema CORS_ORIGINS", () => {
  it("defaults to no origins and parses a comma-separated list", () => {
    expect(envSchema.parse(valid).CORS_ORIGINS).toEqual([]);
    const list = " https://a.example.com , http://localhost:5173 ,";
    expect(envSchema.parse({ ...valid, CORS_ORIGINS: list }).CORS_ORIGINS).toEqual([
      "https://a.example.com",
      "http://localhost:5173",
    ]);
  });

  it.each([
    "*",
    "https://a.example.com/",
    "https://a.example.com/path",
    "example.com",
    "ftp://a.com",
  ])("rejects %s", (origin) => {
    expect(envSchema.safeParse({ ...valid, CORS_ORIGINS: origin }).success).toBe(false);
  });
});

describe("envSchema TRUST_PROXY", () => {
  it.each([
    [undefined, false],
    ["false", false],
    ["true", true],
    ["1", 1],
    ["loopback", "loopback"],
  ])("parses %s", (input, expected) => {
    expect(envSchema.parse({ ...valid, TRUST_PROXY: input }).TRUST_PROXY).toBe(expected);
  });
});

describe("envSchema SEED_SUPERADMIN_*", () => {
  it("falls back to the development defaults", () => {
    expect(envSchema.parse(valid)).toMatchObject({
      SEED_SUPERADMIN_NAME: "Super Admin",
      SEED_SUPERADMIN_EMAIL: "superadmin@lofibill.local",
      SEED_SUPERADMIN_PASSWORD: "ChangeMe123!",
    });
  });

  it("takes the values from the environment and lowercases the email", () => {
    const parsed = envSchema.parse({
      ...valid,
      SEED_SUPERADMIN_NAME: "Root",
      SEED_SUPERADMIN_EMAIL: "Root@Example.COM",
      SEED_SUPERADMIN_PASSWORD: "a-much-better-password",
    });
    expect(parsed).toMatchObject({
      SEED_SUPERADMIN_NAME: "Root",
      SEED_SUPERADMIN_EMAIL: "root@example.com",
      SEED_SUPERADMIN_PASSWORD: "a-much-better-password",
    });
  });

  it("rejects an invalid email and a short password", () => {
    expect(envSchema.safeParse({ ...valid, SEED_SUPERADMIN_EMAIL: "nope" }).success).toBe(false);
    expect(envSchema.safeParse({ ...valid, SEED_SUPERADMIN_PASSWORD: "short" }).success).toBe(
      false
    );
  });
});

describe("envSchema SESSION_*", () => {
  it("defaults to a 7 day session, a 1 day idle timeout and a secure cookie", () => {
    expect(envSchema.parse(valid)).toMatchObject({
      SESSION_ABSOLUTE_TTL: "7d",
      SESSION_IDLE_TTL: "1d",
      SESSION_COOKIE_SECURE: true,
    });
  });

  it.each(["7", "seven days", "-1d", "1y"])("rejects the lifetime %s", (ttl) => {
    expect(envSchema.safeParse({ ...valid, SESSION_ABSOLUTE_TTL: ttl }).success).toBe(false);
  });

  it("refuses an insecure cookie in production only", () => {
    const insecure = { ...valid, SESSION_COOKIE_SECURE: "false" };
    expect(envSchema.safeParse(insecure).success).toBe(true);
    expect(envSchema.safeParse({ ...insecure, NODE_ENV: "production" }).success).toBe(false);
  });
});

describe("envSchema FLEXPRICE_*", () => {
  const key = Buffer.alloc(32, 7).toString("base64");

  it("defaults sync to disabled", () => {
    const env = envSchema.parse(valid);
    expect(env).toMatchObject({
      FLEXPRICE_SYNC_ENABLED: false,
      FLEXPRICE_API_URL: "https://us.api.flexprice.io/v1",
    });
    expect(env.FLEXPRICE_KEY_ENCRYPTION_KEY).toBeUndefined();
  });

  it("rejects FLEXPRICE_SYNC_ENABLED=true without an encryption key", () => {
    expect(envSchema.safeParse({ ...valid, FLEXPRICE_SYNC_ENABLED: "true" }).success).toBe(false);
  });

  it("rejects an encryption key that is not 32 bytes of base64", () => {
    for (const bad of [
      "short",
      Buffer.alloc(16).toString("base64"),
      Buffer.alloc(33).toString("base64"),
    ]) {
      expect(envSchema.safeParse({ ...valid, FLEXPRICE_KEY_ENCRYPTION_KEY: bad }).success).toBe(
        false
      );
    }
  });

  it("accepts a 32 byte base64 key", () => {
    const env = { ...valid, FLEXPRICE_SYNC_ENABLED: "true", FLEXPRICE_KEY_ENCRYPTION_KEY: key };
    expect(envSchema.parse(env).FLEXPRICE_KEY_ENCRYPTION_KEY).toBe(key);
  });

  it("defaults auto-provisioning off with a test-only email domain", () => {
    expect(envSchema.parse(valid)).toMatchObject({
      FLEXPRICE_AUTO_PROVISION: false,
      FLEXPRICE_PROVISION_EMAIL_DOMAIN: "tenants.lofibill.test",
    });
  });

  it("rejects FLEXPRICE_AUTO_PROVISION=true without sync enabled", () => {
    const result = envSchema.safeParse({ ...valid, FLEXPRICE_AUTO_PROVISION: "true" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["FLEXPRICE_AUTO_PROVISION"]);
  });

  it("accepts FLEXPRICE_AUTO_PROVISION=true with sync enabled and a key", () => {
    const env = {
      ...valid,
      FLEXPRICE_SYNC_ENABLED: "true",
      FLEXPRICE_AUTO_PROVISION: "true",
      FLEXPRICE_KEY_ENCRYPTION_KEY: key,
    };
    expect(envSchema.parse(env).FLEXPRICE_AUTO_PROVISION).toBe(true);
  });
});
