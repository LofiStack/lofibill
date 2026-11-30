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

describe("createLofibillClient", () => {
  it("health.get() calls GET /health and returns the parsed body", async () => {
    const { fetch, calls } = setup(json({ status: "ok" }));
    const client = createLofibillClient({ baseUrl: "https://api.test", fetch });

    await expect(client.health.get()).resolves.toEqual({ status: "ok" });

    const [url, init] = calls()[0] ?? [];
    expect(String(url)).toBe("https://api.test/health");
    expect(init?.method).toBe("GET");
  });
});

describe("http", () => {
  const schema = z.object({ id: z.string() });

  it("joins the path onto a base URL with or without a trailing slash or base path", async () => {
    for (const baseUrl of ["https://api.test/v1", "https://api.test/v1/"]) {
      const { fetch, calls } = setup(json({ id: "1" }));
      await createHttp({ baseUrl, fetch }).request(schema, { method: "GET", path: "/invoices" });
      expect(String(calls()[0]?.[0])).toBe("https://api.test/v1/invoices");
    }
  });

  it("sends query params (skipping undefined) and a JSON body", async () => {
    const { fetch, calls } = setup(json({ id: "1" }));
    await createHttp({ baseUrl: "https://api.test", fetch }).request(schema, {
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

  it("resolves headers per request, so a token can change", async () => {
    const { fetch, calls } = setup(() => json({ id: "1" }));
    let token = "a";
    const http = createHttp({
      baseUrl: "https://api.test",
      fetch,
      headers: async () => ({ Authorization: `Bearer ${token}` }),
    });

    await http.request(schema, { method: "GET", path: "/x" });
    token = "b";
    await http.request(schema, { method: "GET", path: "/x" });

    const auth = calls().map(([, init]) => new Headers(init.headers).get("authorization"));
    expect(auth).toEqual(["Bearer a", "Bearer b"]);
  });

  it("throws LofibillApiError with status, body and request id on a non-2xx", async () => {
    const { fetch } = setup(
      json(
        { statusCode: 400, message: ["amount must be positive"] },
        { status: 400, headers: { "x-request-id": "trace-1" } }
      )
    );
    const http = createHttp({ baseUrl: "https://api.test", fetch });

    const error = await http.request(schema, { method: "GET", path: "/x" }).catch((e) => e);

    expect(error).toBeInstanceOf(LofibillApiError);
    expect(error).toMatchObject({ status: 400, requestId: "trace-1" });
    expect(error.message).toBe("400: amount must be positive");
  });

  it("still throws LofibillApiError when the error body isn't JSON", async () => {
    const { fetch } = setup(new Response("<html>Bad gateway</html>", { status: 502 }));
    const http = createHttp({ baseUrl: "https://api.test", fetch });

    await expect(http.request(schema, { method: "GET", path: "/x" })).rejects.toMatchObject({
      status: 502,
      body: undefined,
    });
  });

  it("rejects a 2xx response that doesn't match the contract", async () => {
    const { fetch } = setup(json({ id: 123 }));
    const http = createHttp({ baseUrl: "https://api.test", fetch });

    await expect(http.request(schema, { method: "GET", path: "/x" })).rejects.toBeInstanceOf(
      z.ZodError
    );
  });
});
