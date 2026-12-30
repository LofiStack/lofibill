import { describe, expect, it } from "vitest";

import { createCustomerSchema, listCustomersQuerySchema } from "./customer.js";

const body = { name: "Ada", email: "ada@example.com", currency: "USD" };

describe("createCustomerSchema", () => {
  it("upper-cases the currency", () => {
    expect(createCustomerSchema.parse({ ...body, currency: "usd" }).currency).toBe("USD");
  });

  it.each([{ currency: "XXX" }, { tenant_id: "x" }])("rejects %o", (extra) => {
    expect(createCustomerSchema.safeParse({ ...body, ...extra }).success).toBe(false);
  });
});

describe("listCustomersQuerySchema", () => {
  it("defaults the limit to 20 and reads it from a query string", () => {
    expect(listCustomersQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(listCustomersQuerySchema.parse({ limit: "100" })).toEqual({ limit: 100 });
  });

  it("trims and lowercases the email", () => {
    expect(listCustomersQuerySchema.parse({ email: " ADA@Example.com " }).email).toBe(
      "ada@example.com"
    );
  });

  it.each([{ limit: 0 }, { limit: 101 }, { cursor: "abc" }, { email: "nope" }, { name: "Ada" }])(
    "rejects %o",
    (query) => {
      expect(listCustomersQuerySchema.safeParse(query).success).toBe(false);
    }
  );
});
