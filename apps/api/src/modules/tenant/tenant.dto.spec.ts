import {
  createTenantSchema,
  listTenantsQuerySchema,
  tenantIdSchema,
  tenantResponseSchema,
} from "./tenant.dto.js";

describe("createTenantSchema", () => {
  it("trims the name", () => {
    expect(createTenantSchema.parse({ name: "  Acme Inc. " })).toEqual({ name: "Acme Inc." });
  });

  it.each([{}, { name: "" }, { name: "   " }, { name: "x".repeat(201) }, { name: 1 }])(
    "rejects %j",
    (body) => {
      expect(createTenantSchema.safeParse(body).success).toBe(false);
    }
  );

  it("rejects unknown fields, so credentials can't be supplied by the client", () => {
    expect(
      createTenantSchema.safeParse({ name: "Acme", api_key: "k", api_secret: "s" }).success
    ).toBe(false);
  });
});

describe("listTenantsQuerySchema", () => {
  it("defaults limit to 20 and coerces it from the query string", () => {
    expect(listTenantsQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(listTenantsQuerySchema.parse({ limit: "5" }).limit).toBe(5);
  });

  it.each([{ limit: "0" }, { limit: "101" }, { cursor: "nope" }, { role: "Admin" }])(
    "rejects %j",
    (query) => {
      expect(listTenantsQuerySchema.safeParse(query).success).toBe(false);
    }
  );
});

describe("tenantIdSchema", () => {
  it("accepts a uuid only", () => {
    expect(tenantIdSchema.safeParse("0197e0a8-5b1c-7c3a-9d2e-4f5a6b7c8d9e").success).toBe(true);
    expect(tenantIdSchema.safeParse("1").success).toBe(false);
  });
});

describe("tenantResponseSchema", () => {
  it("has no credential fields", () => {
    expect(Object.keys(tenantResponseSchema.shape)).toEqual([
      "id",
      "name",
      "created_at",
      "updated_at",
    ]);
  });
});
