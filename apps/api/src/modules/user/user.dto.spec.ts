import { createUserSchema, listUsersQuerySchema, updateUserSchema } from "./user.dto.js";

const valid = { name: "Ada Lovelace", email: "ada@example.com", password: "Tr0ub4dor&3x" };

describe("createUserSchema", () => {
  it("names the password rule that failed", () => {
    const result = createUserSchema.safeParse({ ...valid, password: "Password1!" });
    expect(result.error?.issues[0]).toMatchObject({
      path: ["password"],
      message: "This password is too common",
    });
  });

  it("trims and lowercases the email and the name", () => {
    const parsed = createUserSchema.parse({
      ...valid,
      name: "  Ada ",
      email: "  Ada@Example.COM ",
    });
    expect(parsed).toMatchObject({ name: "Ada", email: "ada@example.com" });
  });

  it.each([
    ["a bad email", { email: "nope" }],
    ["a short password", { password: "Aa!1" }],
    ["a password without an uppercase letter", { password: "tr0ub4dor&3x" }],
    ["a password without a lowercase letter", { password: "TR0UB4DOR&3X" }],
    ["a password without a special character", { password: "Tr0ub4dor3xx" }],
    ["a common password", { password: "Password1!" }],
    ["a password containing the email name", { password: "xx-Ada-99!" }],
    ["a too long password", { password: "x".repeat(129) }],
    ["an empty name", { name: "   " }],
    ["an unknown role", { role: "Owner" }],
    ["an unknown status", { status: "Banned" }],
    ["a client-chosen id", { id: "0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e" }],
    ["a client-chosen created_at", { created_at: "2026-01-01T00:00:00Z" }],
  ])("rejects %s", (_label, override) => {
    expect(createUserSchema.safeParse({ ...valid, ...override }).success).toBe(false);
  });

  it("accepts the optional admin fields", () => {
    expect(
      createUserSchema.safeParse({
        ...valid,
        role: "Admin",
        status: "Suspended",
        email_verified: true,
      }).success
    ).toBe(true);
  });
});

describe("updateUserSchema", () => {
  it("accepts any single field", () => {
    expect(updateUserSchema.safeParse({ name: "New" }).success).toBe(true);
    expect(updateUserSchema.safeParse({ status: "Suspended" }).success).toBe(true);
  });

  it("rejects an empty body and unknown fields", () => {
    expect(updateUserSchema.safeParse({}).success).toBe(false);
    expect(updateUserSchema.safeParse({ updated_at: "2026-01-01T00:00:00Z" }).success).toBe(false);
  });

  it("rejects null for a field that is present", () => {
    expect(updateUserSchema.safeParse({ name: null }).success).toBe(false);
  });

  it("applies the password rules to a new password", () => {
    expect(updateUserSchema.safeParse({ password: "Tr0ub4dor&3x" }).success).toBe(true);
    expect(updateUserSchema.safeParse({ password: "Password1!" }).success).toBe(false);
  });

  it("checks the password against the email only when both are sent", () => {
    expect(updateUserSchema.safeParse({ password: "xx-Ada-99!" }).success).toBe(true);
    expect(
      updateUserSchema.safeParse({ email: "ada@example.com", password: "xx-Ada-99!" }).success
    ).toBe(false);
  });
});

describe("listUsersQuerySchema", () => {
  it("defaults the page size and coerces limit from a string", () => {
    expect(listUsersQuerySchema.parse({}).limit).toBe(20);
    expect(listUsersQuerySchema.parse({ limit: "50" }).limit).toBe(50);
  });

  it.each(["0", "101", "abc"])("rejects limit=%s", (limit) => {
    expect(listUsersQuerySchema.safeParse({ limit }).success).toBe(false);
  });

  it("rejects a cursor that is not a uuid and unknown filters", () => {
    expect(listUsersQuerySchema.safeParse({ cursor: "abc" }).success).toBe(false);
    expect(listUsersQuerySchema.safeParse({ sort: "name" }).success).toBe(false);
  });
});
