import { describe, expect, it } from "vitest";

import { listSyncQuerySchema, setFlexpriceKeySchema } from "./flexprice.js";

describe("setFlexpriceKeySchema", () => {
  it("rejects an empty api_key and unknown fields", () => {
    expect(setFlexpriceKeySchema.safeParse({ api_key: "" }).success).toBe(false);
    expect(setFlexpriceKeySchema.safeParse({ api_key: "k", extra: 1 }).success).toBe(false);
    expect(setFlexpriceKeySchema.safeParse({ api_key: "k".repeat(513) }).success).toBe(false);
    expect(setFlexpriceKeySchema.safeParse({ api_key: "k".repeat(512) }).success).toBe(true);
  });
});

describe("listSyncQuerySchema", () => {
  it("defaults the limit and accepts an optional status", () => {
    expect(listSyncQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(listSyncQuerySchema.parse({ status: "failed" }).status).toBe("failed");
    expect(listSyncQuerySchema.safeParse({ status: "nope" }).success).toBe(false);
  });
});
