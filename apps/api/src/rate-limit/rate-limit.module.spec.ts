import type { UserPublic } from "@/database/types/user.table.js";

import { trackerOf } from "./rate-limit.module.js";

describe("trackerOf", () => {
  it("counts staff by user, an API key by tenant and anyone else by IP", () => {
    const ip = "203.0.113.7";
    expect(trackerOf({ user: { id: "u1" } as UserPublic, ip })).toBe("user:u1");
    expect(trackerOf({ user: { kind: "api_key", tenantId: "t1" }, ip })).toBe("tenant:t1");
    expect(trackerOf({ ip })).toBe(`ip:${ip}`);
  });
});
