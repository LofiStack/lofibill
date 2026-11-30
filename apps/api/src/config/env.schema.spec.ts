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
