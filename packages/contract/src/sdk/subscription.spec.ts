import { describe, expect, it } from "vitest";

import {
  createSubscriptionSchema,
  idempotencyKeySchema,
  subscriptionSchema,
} from "./subscription.js";

const CUSTOMER = "0197e0a8-0000-7000-8000-00000000000a";
const PLAN = "0197e0a8-0000-7000-8000-00000000000b";
const body = { customer_id: CUSTOMER, plan_id: PLAN };

describe("createSubscriptionSchema", () => {
  it("lowercases the ids, as they are stored", () => {
    expect(
      createSubscriptionSchema.parse({
        customer_id: CUSTOMER.toUpperCase(),
        plan_id: PLAN.toUpperCase(),
      })
    ).toEqual(body);
  });

  it.each([{ customer_id: "x" }, { plan_id: undefined }, { tenant_id: CUSTOMER }])(
    "rejects %o",
    (extra) => {
      expect(createSubscriptionSchema.safeParse({ ...body, ...extra }).success).toBe(false);
    }
  );
});

describe("idempotencyKeySchema", () => {
  it("trims, and accepts 1 to 255 characters", () => {
    expect(idempotencyKeySchema.parse(" key ")).toBe("key");
    expect(idempotencyKeySchema.safeParse("a".repeat(255)).success).toBe(true);
  });

  it.each([undefined, "", "  ", "a".repeat(256)])("rejects %j", (key) => {
    expect(idempotencyKeySchema.safeParse(key).success).toBe(false);
  });
});

describe("subscriptionSchema", () => {
  it("accepts a status added later", () => {
    const at = "2026-12-24T10:00:00.000Z";
    expect(
      subscriptionSchema.safeParse({
        id: CUSTOMER,
        ...body,
        status: "PastDue",
        currency: "USD",
        amount: 2900,
        billing_interval: "month",
        interval_count: 1,
        started_at: at,
        trial_ends_at: null,
        canceled_at: null,
        created_at: at,
      }).success
    ).toBe(true);
  });
});
