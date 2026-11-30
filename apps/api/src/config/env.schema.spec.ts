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
