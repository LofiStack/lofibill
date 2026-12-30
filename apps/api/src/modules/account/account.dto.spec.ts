import {
  createCustomerSchema,
  listAccountsQuerySchema,
  updateAccountSchema,
} from "./account.dto.js";

describe("createCustomerSchema", () => {
  it("trims and normalises the fields", () => {
    expect(
      createCustomerSchema.parse({
        name: " Ada ",
        email: " Ada@Example.COM ",
        currency: "usd",
        country: "us",
        time_zone: "Europe/London",
      })
    ).toEqual({
      name: "Ada",
      email: "ada@example.com",
      currency: "USD",
      country: "US",
      time_zone: "Europe/London",
    });
  });

  it("needs only name, email and currency", () => {
    expect(
      createCustomerSchema.safeParse({ name: "Ada", email: "a@b.co", currency: "EUR" }).success
    ).toBe(true);
  });

  it.each([
    {},
    { name: "Ada", email: "nope", currency: "USD" },
    { name: "", email: "a@b.co", currency: "USD" },
    { name: "Ada", email: "a@b.co", currency: "DOLLARS" },
    { name: "Ada", email: "a@b.co", currency: "USD", country: "USA" },
    { name: "Ada", email: "a@b.co", currency: "USD", time_zone: "Mars/Base" },
    { name: "Ada", email: "a@b.co", currency: "USD", extra: "x" },
  ])("rejects %j", (body) => {
    expect(createCustomerSchema.safeParse(body).success).toBe(false);
  });
});

describe("updateAccountSchema", () => {
  it("accepts a partial update", () => {
    expect(updateAccountSchema.parse({ name: "New" })).toEqual({ name: "New" });
  });

  it.each([{}, { currency: "EUR" }, { email: "nope" }])("rejects %j", (body) => {
    expect(updateAccountSchema.safeParse(body).success).toBe(false);
  });
});

describe("listAccountsQuerySchema", () => {
  it("defaults limit to 20", () => {
    expect(listAccountsQuerySchema.parse({})).toEqual({ limit: 20 });
  });

  it.each([{ limit: "0" }, { limit: "101" }, { cursor: "nope" }])("rejects %j", (query) => {
    expect(listAccountsQuerySchema.safeParse(query).success).toBe(false);
  });
});
