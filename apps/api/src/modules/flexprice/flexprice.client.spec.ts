import { ConfigService } from "@nestjs/config";

import { FlexpriceClient } from "./flexprice.client.js";
import {
  FlexpriceAuthError,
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
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://flex.test/v1/plans?lookup_key=pro");
    await expect(client.findPlan(KEY, "free")).resolves.toBeUndefined();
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
