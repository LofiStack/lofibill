import { describe, expect, it } from "vitest";

import { listCatalogPlansQuerySchema } from "./plan.js";

describe("listCatalogPlansQuerySchema", () => {
  it("defaults the limit to 20 and reads it from a query string", () => {
    expect(listCatalogPlansQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(listCatalogPlansQuerySchema.parse({ limit: "100" })).toEqual({ limit: 100 });
  });

  it.each([
    { limit: 0 },
    { limit: 101 },
    { limit: 1.5 },
    { cursor: "abc" },
    { status: "Archived" },
  ])("rejects %o", (query) => {
    expect(listCatalogPlansQuerySchema.safeParse(query).success).toBe(false);
  });
});
