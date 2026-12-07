import { envSchema } from "./env.schema.js";

const valid = {
  DATABASE_URL: "postgresql://billing:billing@localhost:5432/billing",
  REDIS_URL: "redis://localhost:6379",
  SECRETS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
};

describe("envSchema SECRETS_ENCRYPTION_KEY", () => {
  it("accepts 32 bytes of base64", () => {
    expect(envSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    ["missing", undefined],
    ["not base64", "not base64!"],
    ["16 bytes", Buffer.alloc(16, 1).toString("base64")],
    ["33 bytes", Buffer.alloc(33, 1).toString("base64")],
  ])("rejects a key that is %s", (_name, key) => {
    expect(envSchema.safeParse({ ...valid, SECRETS_ENCRYPTION_KEY: key }).success).toBe(false);
  });
});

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

describe("envSchema KILLBILL_*", () => {
  it("falls back to the compose.yml development defaults", () => {
    expect(envSchema.parse(valid)).toMatchObject({
      KILLBILL_URL: "http://localhost:8080",
      KILLBILL_USERNAME: "admin",
      KILLBILL_PASSWORD: "password",
      KILLBILL_CREATED_BY: "lofibill-api",
      KILLBILL_TIMEOUT_MS: 10_000,
    });
  });

  it("strips trailing slashes from the URL and coerces the timeout", () => {
    const parsed = envSchema.parse({
      ...valid,
      KILLBILL_URL: "https://billing.example.com//",
      KILLBILL_TIMEOUT_MS: "2500",
    });
    expect(parsed).toMatchObject({
      KILLBILL_URL: "https://billing.example.com",
      KILLBILL_TIMEOUT_MS: 2500,
    });
  });

  it("rejects a malformed URL, an empty credential and a bad timeout", () => {
    expect(envSchema.safeParse({ ...valid, KILLBILL_URL: "ftp://x" }).success).toBe(false);
    expect(envSchema.safeParse({ ...valid, KILLBILL_URL: "killbill" }).success).toBe(false);
    expect(envSchema.safeParse({ ...valid, KILLBILL_USERNAME: "" }).success).toBe(false);
    expect(envSchema.safeParse({ ...valid, KILLBILL_TIMEOUT_MS: "0" }).success).toBe(false);
  });

  it("refuses the default password in production only", () => {
    expect(envSchema.safeParse({ ...valid, NODE_ENV: "production" }).success).toBe(false);
    expect(
      envSchema.safeParse({ ...valid, NODE_ENV: "production", KILLBILL_PASSWORD: "s3cure-pass" })
        .success
    ).toBe(true);
    expect(envSchema.safeParse({ ...valid, NODE_ENV: "development" }).success).toBe(true);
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
    const insecure = { ...valid, SESSION_COOKIE_SECURE: "false", KILLBILL_PASSWORD: "not-default" };
    expect(envSchema.safeParse(insecure).success).toBe(true);
    expect(envSchema.safeParse({ ...insecure, NODE_ENV: "production" }).success).toBe(false);
  });
});
