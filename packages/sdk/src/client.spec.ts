import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { createHttp } from "./http.js";
import { createLofibillClient, LofibillApiError } from "./index.js";

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", ...init.headers },
    ...init,
  });

function setup(response: Response | (() => Response)) {
  const fetch = vi.fn(async () => (typeof response === "function" ? response() : response));
  return { fetch, calls: () => fetch.mock.calls as unknown as [URL, RequestInit][] };
}

const AT = "2026-12-24T10:00:00.000Z";
const ID = "0197e0a8-0000-7000-8000-00000000000a";
const customer = {
  id: ID,
  name: "Ada",
  email: "ada@example.com",
  currency: "USD",
  country: null,
  time_zone: null,
  closed_at: null,
  created_at: AT,
  updated_at: AT,
};
const subscription = {
  id: ID,
  customer_id: ID,
  plan_id: ID,
  status: "Active",
  currency: "USD",
  amount: 2900,
  billing_interval: "month",
  interval_count: 1,
  started_at: AT,
  trial_ends_at: null,
  canceled_at: null,
  created_at: AT,
};

function clientFor(response: Response) {
  const { fetch, calls } = setup(response);
  const client = createLofibillClient({ apiKey: "lb_x", baseUrl: "https://api.test", fetch });
  const sent = () => {
    const [url, init] = calls()[0] ?? [];
    const headers = new Headers(init?.headers);
    return {
      url: String(url),
      method: init?.method,
      body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      authorization: headers.get("authorization"),
      idempotencyKey: headers.get("idempotency-key"),
    };
  };
  return { client, sent };
}

/** A `fetch` that never answers: it only settles when its signal aborts. */
const hangingFetch: typeof fetch = (_url, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  });

describe("createLofibillClient", () => {
  it("plans.list() calls GET /v1/plans", async () => {
    const page = { data: [], next_cursor: null };
    const { client, sent } = clientFor(json(page));

    await expect(client.plans.list({ limit: 5 })).resolves.toEqual(page);
    expect(sent()).toMatchObject({
      url: "https://api.test/v1/plans?limit=5",
      method: "GET",
      body: undefined,
      authorization: "Bearer lb_x",
    });
  });

  it("customers.create() calls POST /v1/customers with the input", async () => {
    const input = { name: "Ada", email: "ada@example.com", currency: "usd" };
    const { client, sent } = clientFor(json(customer, { status: 201 }));

    await expect(client.customers.create(input)).resolves.toEqual(customer);
    expect(sent()).toMatchObject({
      url: "https://api.test/v1/customers",
      method: "POST",
      body: input,
      authorization: "Bearer lb_x",
    });
  });

  it("customers.list() calls GET /v1/customers with the query", async () => {
    const page = { data: [customer], next_cursor: null };
    const { client, sent } = clientFor(json(page));

    await expect(client.customers.list({ email: "ada@example.com" })).resolves.toEqual(page);
    expect(sent()).toMatchObject({
      url: "https://api.test/v1/customers?email=ada%40example.com",
      method: "GET",
      body: undefined,
      authorization: "Bearer lb_x",
    });
  });

  it("subscriptions.create() calls POST /v1/subscriptions with the Idempotency-Key", async () => {
    const input = { customer_id: ID, plan_id: ID };
    const { client, sent } = clientFor(json(subscription, { status: 201 }));

    await expect(
      client.subscriptions.create(input, { idempotencyKey: "order-1" })
    ).resolves.toEqual(subscription);
    expect(sent()).toEqual({
      url: "https://api.test/v1/subscriptions",
      method: "POST",
      body: input,
      authorization: "Bearer lb_x",
      idempotencyKey: "order-1",
    });
  });

  it.each([undefined, {}, { idempotencyKey: "" }, { idempotencyKey: "  " }])(
    "rejects subscriptions.create() with options %j before any request",
    async (options) => {
      const { fetch } = setup(json(subscription, { status: 201 }));
      const client = createLofibillClient({ apiKey: "lb_x", baseUrl: "https://api.test", fetch });
      // What a plain JavaScript caller can do.
      const create = client.subscriptions.create as (...args: unknown[]) => Promise<unknown>;

      await expect(create({ customer_id: ID, plan_id: ID }, options)).rejects.toThrow(
        new TypeError("idempotencyKey is required")
      );
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it("returns a status added after the client was built", async () => {
    const { client } = clientFor(json({ ...subscription, status: "PastDue" }));

    await expect(
      client.subscriptions.create({ customer_id: ID, plan_id: ID }, { idempotencyKey: "k" })
    ).resolves.toMatchObject({ status: "PastDue" });
  });

  it("returns enum values added after the client was built", async () => {
    const page = {
      data: [
        {
          id: ID,
          code: "pro",
          name: "Pro",
          description: null,
          currency: "USD",
          amount: 2900,
          billing_interval: "decade",
          interval_count: 1,
          trial_days: 0,
          features: [
            {
              key: "calls",
              name: "Calls",
              type: "credit",
              is_enabled: true,
              limit_value: 10,
              reset_period: "hour",
              enforcement: "warn",
            },
          ],
        },
      ],
      next_cursor: null,
    };
    await expect(clientFor(json(page)).client.plans.list()).resolves.toEqual(page);

    const created = { ...subscription, billing_interval: "decade" };
    await expect(
      clientFor(json(created, { status: 201 })).client.subscriptions.create(
        { customer_id: ID, plan_id: ID },
        { idempotencyKey: "k" }
      )
    ).resolves.toEqual(created);
  });

  it("throws LofibillApiError on a 409, without the API key in it", async () => {
    const body = { statusCode: 409, message: "Customer already has a subscription" };
    const { client } = clientFor(
      json(body, { status: 409, headers: { "x-request-id": "trace-2" } })
    );

    const error = await client.subscriptions
      .create({ customer_id: ID, plan_id: ID }, { idempotencyKey: "k" })
      .catch((e) => e);

    expect(error).toBeInstanceOf(LofibillApiError);
    expect(error).toMatchObject({ status: 409, body, requestId: "trace-2" });
    expect(`${error.message} ${JSON.stringify(error.body)}`).not.toContain("lb_x");
  });

  it("throws TypeError for an empty API key", () => {
    expect(() => createLofibillClient({ apiKey: "", baseUrl: "https://api.test" })).toThrow(
      TypeError
    );
  });

  it("rejects a key that can't be a header without repeating it", () => {
    let error: unknown;
    try {
      createLofibillClient({ apiKey: "lb_se\ncret", baseUrl: "https://api.test" });
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(TypeError);
    expect(String((error as TypeError).message)).not.toContain("cret");
    expect((error as TypeError).cause).toBeUndefined();
  });

  it("gives up with a TimeoutError after timeoutMs", async () => {
    const client = createLofibillClient({
      apiKey: "lb_x",
      baseUrl: "https://api.test",
      timeoutMs: 10,
      fetch: hangingFetch,
    });

    await expect(client.plans.list()).rejects.toMatchObject({ name: "TimeoutError" });
  });

  it("applies the timeout to the response body too", async () => {
    const client = createLofibillClient({
      apiKey: "lb_x",
      baseUrl: "https://api.test",
      timeoutMs: 10,
      fetch: async (_url, init) =>
        new Response(
          new ReadableStream({
            start(controller) {
              init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
            },
          })
        ),
    });

    await expect(client.plans.list()).rejects.toMatchObject({ name: "TimeoutError" });
  });

  it("aborts on the caller's signal", async () => {
    const client = createLofibillClient({
      apiKey: "lb_x",
      baseUrl: "https://api.test",
      fetch: hangingFetch,
    });
    const controller = new AbortController();
    const pending = client.plans.list({}, { signal: controller.signal });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("http", () => {
  const schema = z.object({ id: z.string() });

  it("joins the path onto a base URL with or without a trailing slash or base path", async () => {
    for (const baseUrl of ["https://api.test/v1", "https://api.test/v1/"]) {
      const { fetch, calls } = setup(json({ id: "1" }));
      await createHttp({ apiKey: "lb_x", baseUrl, fetch }).request(schema, {
        method: "GET",
        path: "/invoices",
      });
      expect(String(calls()[0]?.[0])).toBe("https://api.test/v1/invoices");
    }
  });

  it("sends query params (skipping undefined) and a JSON body", async () => {
    const { fetch, calls } = setup(json({ id: "1" }));
    await createHttp({ apiKey: "lb_x", baseUrl: "https://api.test", fetch }).request(schema, {
      method: "POST",
      path: "/invoices",
      query: { limit: 20, cursor: undefined, paid: false },
      body: { amount: 500 },
    });

    const [url, init] = calls()[0] ?? [];
    expect(String(url)).toBe("https://api.test/invoices?limit=20&paid=false");
    expect(init?.body).toBe('{"amount":500}');
    expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  });

  it("throws LofibillApiError with status, body and request id on a non-2xx", async () => {
    const { fetch } = setup(
      json(
        { statusCode: 400, message: ["amount must be positive"] },
        { status: 400, headers: { "x-request-id": "trace-1" } }
      )
    );
    const http = createHttp({ apiKey: "lb_x", baseUrl: "https://api.test", fetch });

    const error = await http.request(schema, { method: "GET", path: "/x" }).catch((e) => e);

    expect(error).toBeInstanceOf(LofibillApiError);
    expect(error).toMatchObject({ status: 400, requestId: "trace-1" });
    expect(error.message).toBe("400: amount must be positive");
  });

  it("still throws LofibillApiError when the error body isn't JSON", async () => {
    const { fetch } = setup(new Response("<html>Bad gateway</html>", { status: 502 }));
    const http = createHttp({ apiKey: "lb_x", baseUrl: "https://api.test", fetch });

    await expect(http.request(schema, { method: "GET", path: "/x" })).rejects.toMatchObject({
      status: 502,
      body: undefined,
    });
  });

  it("rejects a 2xx response that doesn't match the contract", async () => {
    const { fetch } = setup(json({ id: 123 }));
    const http = createHttp({ apiKey: "lb_x", baseUrl: "https://api.test", fetch });

    await expect(http.request(schema, { method: "GET", path: "/x" })).rejects.toBeInstanceOf(
      z.ZodError
    );
  });
});
