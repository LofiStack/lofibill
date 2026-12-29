import { ConfigService } from "@nestjs/config";

import { FlexpriceClient } from "./flexprice.client.js";
import {
  FlexpriceAuthError,
  FlexpriceConflictError,
  FlexpriceRejectedError,
  FlexpriceTransientError,
} from "./flexprice.errors.js";

const KEY = "sk_secret_key_123";

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

function setup(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) =>
    respond(String(url), init ?? {})
  );
  const config = { get: () => "https://flex.test/v1/" } as unknown as ConfigService;
  const client = new FlexpriceClient(config as never);
  client.fetchImpl = fetchMock as unknown as typeof fetch;
  return { client, fetchMock };
}

describe("FlexpriceClient.request", () => {
  it("sends x-api-key and json body", async () => {
    const { client, fetchMock } = setup(() => json({ id: "c1" }));
    await expect(client.request(KEY, "POST", "/customers", { a: 1 })).resolves.toEqual({
      id: "c1",
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://flex.test/v1/customers");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ "x-api-key": KEY, "content-type": "application/json" });
    expect(init.body).toBe('{"a":1}');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("maps 503 to FlexpriceTransientError", async () => {
    const { client } = setup(() => json({ message: "down" }, { status: 503 }));
    await expect(client.request(KEY, "GET", "/x")).rejects.toBeInstanceOf(FlexpriceTransientError);
  });

  it("maps 429 with Retry-After: 7 to a transient error carrying 7000 ms", async () => {
    const { client } = setup(() =>
      json({ message: "slow down" }, { status: 429, headers: { "retry-after": "7" } })
    );
    await expect(client.request(KEY, "GET", "/x")).rejects.toMatchObject({
      name: "FlexpriceTransientError",
      retryAfterMs: 7000,
    });
  });

  it("maps a network failure to a transient error", async () => {
    const { client } = setup(() => {
      throw new TypeError("fetch failed");
    });
    await expect(client.request(KEY, "GET", "/x")).rejects.toBeInstanceOf(FlexpriceTransientError);
  });

  it("maps 401 and 403 to FlexpriceAuthError", async () => {
    for (const status of [401, 403]) {
      const { client } = setup(() => json({ error: { message: "bad key" } }, { status }));
      await expect(client.request(KEY, "GET", "/x")).rejects.toBeInstanceOf(FlexpriceAuthError);
    }
  });

  it("maps 400 to FlexpriceRejectedError carrying the status", async () => {
    const { client } = setup(() => json({ message: "invalid name" }, { status: 400 }));
    const error = (await client
      .request(KEY, "POST", "/x", {})
      .catch((e: unknown) => e)) as Error & { status: number };
    expect(error).toBeInstanceOf(FlexpriceRejectedError);
    expect(error.status).toBe(400);
    expect(error.message).toContain("400");
    expect(error.message).toContain("invalid name");
  });

  it("error messages never contain the api key or request body", async () => {
    const { client } = setup(() => json({ message: "nope" }, { status: 400 }));
    const error = (await client
      .request(KEY, "POST", "/x", { secret: "payload-value" })
      .catch((e: unknown) => e)) as Error & { status: number };
    expect(error.message).not.toContain(KEY);
    expect(error.message).not.toContain("payload-value");
  });
});

describe("FlexpriceClient helpers", () => {
  it("findCustomer returns undefined on not found", async () => {
    const { client } = setup(() => json({ message: "not found" }, { status: 404 }));
    await expect(client.findCustomer(KEY, "tenant-1")).resolves.toBeUndefined();
  });

  it("findCustomer returns the customer id", async () => {
    const { client, fetchMock } = setup(() => json({ id: "c9", external_id: "t1" }));
    await expect(client.findCustomer(KEY, "t 1")).resolves.toEqual({ id: "c9" });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://flex.test/v1/customers/external/t%201");
  });

  it("findFeature compares lookup_key client-side", async () => {
    const { client } = setup(() =>
      json({
        items: [
          { id: "f1", lookup_key: "other" },
          { id: "f2", lookup_key: "seats" },
        ],
      })
    );
    await expect(client.findFeature(KEY, "seats")).resolves.toEqual({ id: "f2" });
    await expect(client.findFeature(KEY, "missing")).resolves.toBeUndefined();
  });

  it("findPlan queries by lookup_key and compares client-side", async () => {
    const { client, fetchMock } = setup(() => json({ items: [{ id: "p1", lookup_key: "pro" }] }));
    await expect(client.findPlan(KEY, "pro")).resolves.toEqual({ id: "p1" });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://flex.test/v1/plans?lookup_key=pro&limit=1000"
    );
    await expect(client.findPlan(KEY, "free")).resolves.toBeUndefined();
  });

  it("findSubscription searches every status and compares lookup_key client-side", async () => {
    const { client, fetchMock } = setup(() =>
      json({
        items: [
          { id: "s1", lookup_key: "other" },
          { id: "s2", lookup_key: "sub-1" },
        ],
      })
    );
    await expect(client.findSubscription(KEY, "sub-1")).resolves.toEqual({ id: "s2" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://flex.test/v1/subscriptions/search");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      subscription_status: ["active", "paused", "cancelled", "incomplete", "trialing", "draft"],
      limit: 100,
      filters: [
        {
          field: "lookup_key",
          operator: "eq",
          data_type: "string",
          value: { string: "sub-1" },
        },
      ],
    });
    await expect(client.findSubscription(KEY, "missing")).resolves.toBeUndefined();
  });

  it("listPlanEntitlements returns each entitlement's id and feature_id", async () => {
    const { client, fetchMock } = setup(() =>
      json({
        items: [{ id: "e1", feature_id: "f1", plan_id: "p 1", is_enabled: true }],
        pagination: { total: 1 },
      })
    );
    await expect(client.listPlanEntitlements(KEY, "p 1")).resolves.toEqual([
      { id: "e1", feature_id: "f1" },
    ]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://flex.test/v1/plans/p%201/entitlements");
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("GET");
  });

  it("listPlanEntitlements reads null items as none and a wrong shape as transient", async () => {
    const { client } = setup(() => json({ items: null }));
    await expect(client.listPlanEntitlements(KEY, "p1")).resolves.toEqual([]);
    const bad = setup(() => json({ items: [{ id: 1 }] }));
    await expect(bad.client.listPlanEntitlements(KEY, "p1")).rejects.toBeInstanceOf(
      FlexpriceTransientError
    );
  });

  it("create and update helpers hit the noted paths", async () => {
    const { client, fetchMock } = setup(() => json({ id: "x" }));
    await client.createCustomer(KEY, { external_id: "e", name: "n" });
    await client.updateCustomer(KEY, "e", { name: "m" });
    await client.createFeature(KEY, { name: "n", type: "boolean", lookup_key: "k" });
    await client.updateFeature(KEY, "f1", { name: "m" });
    await client.createPlan(KEY, { name: "n", lookup_key: "k" });
    await client.updatePlan(KEY, "p1", { name: "m" });
    await client.createPrice(KEY, { entity_id: "p1" });
    await client.createEntitlement(KEY, { plan_id: "p1", feature_id: "f1" });
    await client.updateEntitlement(KEY, "e1", { is_enabled: true });
    await client.createSubscription(KEY, {
      customer_id: "c1",
      plan_id: "p1",
      lookup_key: "k",
      currency: "usd",
      billing_period: "MONTHLY",
    });
    const calls = fetchMock.mock.calls.map(
      ([url, init]) =>
        `${(init as RequestInit).method} ${String(url).replace("https://flex.test/v1", "")}`
    );
    expect(calls).toEqual([
      "POST /customers",
      "PUT /customers?external_customer_id=e",
      "POST /features",
      "PUT /features/f1",
      "POST /plans",
      "PUT /plans/p1",
      "POST /prices",
      "POST /entitlements",
      "PUT /entitlements/e1",
      "POST /subscriptions",
    ]);
  });

  it("delete helpers resolve to undefined; deletePrice sends an empty json body", async () => {
    const { client, fetchMock } = setup(() => json({ message: "ok" }));
    await expect(client.deletePrice(KEY, "pr1")).resolves.toBeUndefined();
    await expect(client.deleteEntitlement(KEY, "e1")).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://flex.test/v1/prices/pr1");
    expect(init.method).toBe("DELETE");
    expect(init.body).toBe("{}");
  });
});

describe("FlexpriceClient edge cases", () => {
  it("maps 409 to FlexpriceRejectedError with status 409", async () => {
    const { client } = setup(() => json({ message: "exists" }, { status: 409 }));
    await expect(client.request(KEY, "POST", "/x", {})).rejects.toMatchObject({
      name: "FlexpriceRejectedError",
      status: 409,
    });
  });

  it("maps a TimeoutError rejection to a transient error", async () => {
    const { client } = setup(() => {
      throw new DOMException("timed out", "TimeoutError");
    });
    await expect(client.request(KEY, "GET", "/x")).rejects.toBeInstanceOf(FlexpriceTransientError);
  });

  it("reads Retry-After as an HTTP date and clamps it to one hour", async () => {
    const soon = new Date(Date.now() + 30_000).toUTCString();
    let { client } = setup(() => json({}, { status: 429, headers: { "retry-after": soon } }));
    const error = (await client.request(KEY, "GET", "/x").catch((e: unknown) => e)) as {
      retryAfterMs: number;
    };
    expect(error.retryAfterMs).toBeGreaterThan(20_000);
    expect(error.retryAfterMs).toBeLessThanOrEqual(30_000);
    ({ client } = setup(() => json({}, { status: 429, headers: { "retry-after": "999999" } })));
    await expect(client.request(KEY, "GET", "/x")).rejects.toMatchObject({
      retryAfterMs: 3_600_000,
    });
  });

  it("a malformed 2xx body is transient, without the body in the message", async () => {
    const { client } = setup(() => new Response("<html>secret-body</html>", { status: 200 }));
    const error = (await client.request(KEY, "GET", "/x").catch((e: unknown) => e)) as Error;
    expect(error).toBeInstanceOf(FlexpriceTransientError);
    expect(error.message).toContain("unreadable");
    expect(error.message).not.toContain("secret-body");
  });

  it("a body-read failure is transient", async () => {
    const broken = new Response("x", { status: 200 });
    broken.text = () => Promise.reject(new TypeError("terminated"));
    const { client } = setup(() => broken);
    await expect(client.request(KEY, "GET", "/x")).rejects.toBeInstanceOf(FlexpriceTransientError);
  });

  it("a response of the wrong shape is transient from helpers", async () => {
    const { client } = setup(() => json({ nope: true }));
    await expect(client.createPlan(KEY, { name: "n" })).rejects.toBeInstanceOf(
      FlexpriceTransientError
    );
    await expect(client.findFeature(KEY, "k")).resolves.toBeUndefined();
    await expect(client.findCustomer(KEY, "k")).rejects.toBeInstanceOf(FlexpriceTransientError);
  });

  it("deletes succeed on an empty 204 or non-JSON body", async () => {
    const { client } = setup(() => new Response(null, { status: 204 }));
    await expect(client.deletePrice(KEY, "p")).resolves.toBeUndefined();
    await expect(client.deleteEntitlement(KEY, "e")).resolves.toBeUndefined();
    const html = setup(() => new Response("<ok>", { status: 200 })).client;
    await expect(html.deleteEntitlement(KEY, "e")).resolves.toBeUndefined();
  });

  it("findCustomer rethrows non-404 errors", async () => {
    const { client } = setup(() => json({ message: "x" }, { status: 400 }));
    await expect(client.findCustomer(KEY, "c")).rejects.toBeInstanceOf(FlexpriceRejectedError);
    const auth = setup(() => json({ message: "x" }, { status: 401 })).client;
    await expect(auth.findCustomer(KEY, "c")).rejects.toBeInstanceOf(FlexpriceAuthError);
  });
});

describe("FlexpriceClient provisioning calls", () => {
  const credentials = { email: "t@x.test", password: "pw-12345678" };

  it("signup posts to /auth/signup without x-api-key and returns the token and tenant id", async () => {
    const { client, fetchMock } = setup(() =>
      json({ token: "jwt1", user_id: "u1", tenant_id: "ten1" })
    );
    await expect(client.signup({ ...credentials, tenantName: "Acme" })).resolves.toEqual({
      token: "jwt1",
      tenantId: "ten1",
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://flex.test/v1/auth/signup");
    expect(init.method).toBe("POST");
    expect(init.headers).not.toHaveProperty("x-api-key");
    expect(JSON.parse(init.body as string)).toEqual({
      email: "t@x.test",
      password: "pw-12345678",
      tenant_name: "Acme",
    });
  });

  it("signup maps a 409 to FlexpriceConflictError", async () => {
    const { client } = setup(() => json({ code: "already_exists" }, { status: 409 }));
    await expect(client.signup({ ...credentials, tenantName: "Acme" })).rejects.toBeInstanceOf(
      FlexpriceConflictError
    );
  });

  it("login maps a 401 to FlexpriceAuthError and never echoes the password", async () => {
    const { client } = setup(() => json({ message: "bad credentials" }, { status: 401 }));
    const error = await client.login(credentials).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FlexpriceAuthError);
    expect((error as Error).message).not.toContain("pw-12345678");
  });

  it("listEnvironments sends the bearer token and returns the environments", async () => {
    const { client, fetchMock } = setup(() =>
      json({ environments: [{ id: "env_1", name: "Sandbox", type: "development" }], total: 1 })
    );
    await expect(client.listEnvironments("jwt1")).resolves.toEqual([
      { id: "env_1", name: "Sandbox", type: "development" },
    ]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://flex.test/v1/environments");
    expect(init.headers).toMatchObject({ authorization: "Bearer jwt1" });
  });

  it("createApiKey sends the environment header and returns the plain key", async () => {
    const { client, fetchMock } = setup(() =>
      json({ secret: { id: "s1" }, api_key: "sk_x" }, { status: 201 })
    );
    await expect(client.createApiKey("jwt1", "env_1", "lofibill-0")).resolves.toBe("sk_x");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://flex.test/v1/secrets/api/keys");
    expect(init.headers).toMatchObject({
      authorization: "Bearer jwt1",
      "x-environment-id": "env_1",
    });
    expect(JSON.parse(init.body as string)).toEqual({ name: "lofibill-0", type: "private_key" });
  });

  it("createApiKey fails permanently when the response has no api_key", async () => {
    const { client } = setup(() => json({ secret: { id: "s1" } }, { status: 201 }));
    await expect(client.createApiKey("jwt1", "env_1", "k")).rejects.toBeInstanceOf(
      FlexpriceRejectedError
    );
  });

  it("listApiKeys sends the bearer token and environment and returns id and name", async () => {
    const { client, fetchMock } = setup(() =>
      json({ items: [{ id: "s1", name: "lofibill-0", type: "private_key" }], pagination: {} })
    );
    await expect(client.listApiKeys("jwt1", "env_1")).resolves.toEqual([
      { id: "s1", name: "lofibill-0" },
    ]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://flex.test/v1/secrets/api/keys");
    expect(init.method).toBe("GET");
    expect(init.headers).toMatchObject({
      authorization: "Bearer jwt1",
      "x-environment-id": "env_1",
    });
  });

  it("deleteApiKey sends DELETE for the key id and accepts an empty 204", async () => {
    const { client, fetchMock } = setup(() => new Response(null, { status: 204 }));
    await expect(client.deleteApiKey("jwt1", "env_1", "s 1")).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://flex.test/v1/secrets/api/keys/s%201");
    expect(init.method).toBe("DELETE");
    expect(init.headers).toMatchObject({ "x-environment-id": "env_1" });
  });
});
