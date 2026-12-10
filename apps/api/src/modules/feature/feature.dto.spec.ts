import {
  createFeatureSchema,
  listFeaturesQuerySchema,
  updateFeatureSchema,
} from "./feature.dto.js";

describe("createFeatureSchema", () => {
  it("accepts a quota with a unit", () => {
    expect(
      createFeatureSchema.parse({
        key: "api_calls",
        name: " API calls ",
        type: "quota",
        unit: "request",
      })
    ).toEqual({ key: "api_calls", name: "API calls", type: "quota", unit: "request" });
  });

  it("accepts a flag without a unit", () => {
    expect(createFeatureSchema.safeParse({ key: "sso", name: "SSO", type: "flag" }).success).toBe(
      true
    );
  });

  it.each([
    ["a flag with a unit", { key: "sso", name: "SSO", type: "flag", unit: "x" }],
    ["a key with uppercase", { key: "ApiCalls", name: "x", type: "quota" }],
    ["a key starting with a digit", { key: "1st", name: "x", type: "quota" }],
    ["a key with a dash", { key: "api-calls", name: "x", type: "quota" }],
    ["a key over 64 characters", { key: "a".repeat(65), name: "x", type: "quota" }],
    ["an unknown type", { key: "x", name: "x", type: "meter" }],
    ["an unknown field", { key: "x", name: "x", type: "flag", status: "Archived" }],
  ])("rejects %s", (_name, body) => {
    expect(createFeatureSchema.safeParse(body).success).toBe(false);
  });
});

describe("updateFeatureSchema", () => {
  it("accepts null to clear the unit and description", () => {
    expect(updateFeatureSchema.parse({ unit: null, description: null })).toEqual({
      unit: null,
      description: null,
    });
  });

  it.each([{}, { key: "new_key" }, { type: "flag" }])("rejects %j", (body) => {
    expect(updateFeatureSchema.safeParse(body).success).toBe(false);
  });
});

describe("listFeaturesQuerySchema", () => {
  it("defaults to the first page of active features", () => {
    expect(listFeaturesQuerySchema.parse({})).toEqual({ limit: 20, status: "Active" });
  });

  it.each([{ type: "meter" }, { status: "Deleted" }, { limit: "101" }])("rejects %j", (query) => {
    expect(listFeaturesQuerySchema.safeParse(query).success).toBe(false);
  });
});
