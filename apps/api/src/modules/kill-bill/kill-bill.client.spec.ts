import type { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";

import { KillBillClient } from "./kill-bill.client.js";
import { KillBillError } from "./kill-bill.error.js";

const settings = {
  KILLBILL_URL: "http://killbill.test:8080",
  KILLBILL_USERNAME: "admin",
  KILLBILL_PASSWORD: "secret",
  KILLBILL_CREATED_BY: "lofibill-api",
  KILLBILL_TIMEOUT_MS: 5000,
};

const configService = { get: (key: keyof typeof settings) => settings[key] } as ConfigService<
  Env,
  true
>;
const basicAuth = `Basic ${Buffer.from("admin:secret").toString("base64")}`;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe("KillBillClient", () => {
  const fetchMock = vi.fn<typeof fetch>();
  const client = new KillBillClient(configService);

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function lastCall() {
    const [url, init] = fetchMock.mock.calls.at(-1) ?? [];
    return {
      url: String(url),
      init: init as RequestInit,
      headers: init?.headers as Record<string, string>,
    };
  }

  describe("request", () => {
    it("calls /1.0/kb with the admin auth and audit author, and parses the JSON body", async () => {
      fetchMock.mockResolvedValue(json({ tenantId: "t1" }));

      await expect(client.request("GET", "/tenants/t1")).resolves.toEqual({ tenantId: "t1" });

      const { url, init, headers } = lastCall();
      expect(url).toBe("http://killbill.test:8080/1.0/kb/tenants/t1");
      expect(init.method).toBe("GET");
      expect(init.body).toBeUndefined();
      expect(headers).toMatchObject({
        Authorization: basicAuth,
        Accept: "application/json",
        "X-Killbill-CreatedBy": "lofibill-api",
      });
      expect(headers).not.toHaveProperty("Content-Type");
      expect(headers).not.toHaveProperty("X-Killbill-ApiKey");
    });

    it("sends a JSON body with its content type", async () => {
      fetchMock.mockResolvedValue(new Response(null, { status: 201 }));

      await client.request("POST", "/tenants", { body: { apiKey: "k", apiSecret: "s" } });

      const { init, headers } = lastCall();
      expect(init.body).toBe('{"apiKey":"k","apiSecret":"s"}');
      expect(headers["Content-Type"]).toBe("application/json");
    });

    it("adds the tenant's key and secret only when given", async () => {
      fetchMock.mockResolvedValue(json([]));

      await client.request("GET", "/accounts", { tenant: { apiKey: "bob", apiSecret: "lazar" } });

      expect(lastCall().headers).toMatchObject({
        "X-Killbill-ApiKey": "bob",
        "X-Killbill-ApiSecret": "lazar",
      });
    });

    it("builds the query string and skips undefined values", async () => {
      fetchMock.mockResolvedValue(json([]));

      await client.request("GET", "/accounts/pagination", {
        query: { offset: 0, limit: 25, externalKey: undefined },
      });

      expect(lastCall().url).toBe(
        "http://killbill.test:8080/1.0/kb/accounts/pagination?offset=0&limit=25"
      );
    });

    it.each(["PUT", "PATCH", "DELETE"] as const)("sends a %s with its body", async (method) => {
      fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

      await client.request(method, "/accounts/a1", { body: { name: "New" } });

      const { init, headers } = lastCall();
      expect(init.method).toBe(method);
      expect(init.body).toBe('{"name":"New"}');
      expect(headers["Content-Type"]).toBe("application/json");
    });

    it("returns undefined for an empty body", async () => {
      fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

      await expect(client.request("DELETE", "/accounts/a1")).resolves.toBeUndefined();
    });

    it("throws a KillBillError carrying the status and Kill Bill's message", async () => {
      fetchMock.mockResolvedValue(json({ message: "Tenant already exists" }, 409));

      const error = await client.request("POST", "/tenants").catch((e: unknown) => e);

      expect(error).toBeInstanceOf(KillBillError);
      expect(error).toMatchObject({ status: 409, message: "Tenant already exists" });
    });

    it("falls back to the status text when the error body is not JSON", async () => {
      fetchMock.mockResolvedValue(
        new Response("<html>", { status: 502, statusText: "Bad Gateway" })
      );

      await expect(client.request("GET", "/accounts")).rejects.toMatchObject({
        status: 502,
        message: "Bad Gateway",
      });
    });

    it("lets a network failure propagate", async () => {
      fetchMock.mockRejectedValue(new TypeError("fetch failed"));

      await expect(client.request("GET", "/accounts")).rejects.toThrow("fetch failed");
    });

    it("passes a timeout signal to fetch", async () => {
      fetchMock.mockResolvedValue(json({}));

      await client.request("GET", "/accounts");

      expect(lastCall().init.signal).toBeInstanceOf(AbortSignal);
    });
  });

  describe("create", () => {
    const id = "366ea776-acfb-4623-9fd7-0efb0c6de0de";
    const created = (location: string | null) =>
      new Response(null, { status: 201, headers: location ? { Location: location } : {} });

    it("POSTs the body and returns the id from the Location header", async () => {
      fetchMock.mockResolvedValue(created(`http://killbill.test:8080/1.0/kb/tenants/${id}`));

      await expect(client.create("/tenants", { body: { apiKey: "k" } })).resolves.toBe(id);

      const { url, init, headers } = lastCall();
      expect(url).toBe("http://killbill.test:8080/1.0/kb/tenants");
      expect(init.method).toBe("POST");
      expect(init.body).toBe('{"apiKey":"k"}');
      expect(headers.Authorization).toBe(basicAuth);
    });

    it("ignores a trailing slash in the Location", async () => {
      fetchMock.mockResolvedValue(created(`/1.0/kb/accounts/${id}/`));

      await expect(client.create("/accounts")).resolves.toBe(id);
    });

    it("throws when Kill Bill sends no Location, since the id would be lost", async () => {
      fetchMock.mockResolvedValue(created(null));

      await expect(client.create("/tenants")).rejects.toBeInstanceOf(KillBillError);
    });

    it("throws a KillBillError for a non-2xx status", async () => {
      fetchMock.mockResolvedValue(json({ message: "Tenant already exists" }, 409));

      await expect(client.create("/tenants")).rejects.toMatchObject({
        status: 409,
        message: "Tenant already exists",
      });
    });
  });

  describe("isHealthy", () => {
    it("is true on a 2xx from /1.0/healthcheck", async () => {
      fetchMock.mockResolvedValue(json({}));

      await expect(client.isHealthy()).resolves.toBe(true);
      expect(lastCall().url).toBe("http://killbill.test:8080/1.0/healthcheck");
      expect(lastCall().headers.Authorization).toBe(basicAuth);
    });

    it("is false on a non-2xx and when Kill Bill is unreachable", async () => {
      fetchMock.mockResolvedValueOnce(json({}, 503));
      await expect(client.isHealthy()).resolves.toBe(false);

      fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
      await expect(client.isHealthy()).resolves.toBe(false);
    });
  });
});
