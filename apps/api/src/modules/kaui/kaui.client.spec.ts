import type { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";

import { KauiClient } from "./kaui.client.js";
import { KauiError } from "./kaui.error.js";

const settings = {
  KAUI_URL: "http://kaui.test:9090" as string | undefined,
  KAUI_USERNAME: "admin",
  KAUI_PASSWORD: "secret",
  KILLBILL_TIMEOUT_MS: 5000,
};

const config = { get: (key: keyof typeof settings) => settings[key] } as ConfigService<Env, true>;

const page = (token: string, cookie?: string) =>
  new Response(`<form><input type="hidden" name="authenticity_token" value="${token}" /></form>`, {
    status: 200,
    headers: cookie ? { "set-cookie": `${cookie}; path=/; HttpOnly` } : {},
  });
const redirect = (location: string, cookie?: string) =>
  new Response(null, {
    status: 302,
    headers: { location, ...(cookie && { "set-cookie": `${cookie}; path=/; HttpOnly` }) },
  });

describe("KauiClient", () => {
  const fetchMock = vi.fn<typeof fetch>();
  const client = new KauiClient(config);
  const tenant = { name: "Acme Inc.", apiKey: "lb_abc", apiSecret: "s3cret/+=" };

  /** Kaui as it behaves on the happy path: sign in, then add the tenant. */
  function happyKaui() {
    fetchMock.mockImplementation(async (input, init) => {
      const { pathname } = new URL(String(input));
      const method = init?.method ?? "GET";
      if (pathname === "/users/sign_in" && method === "GET") return page("login-token", "_kaui=a");
      if (pathname === "/users/sign_in" && method === "POST") return redirect("/", "_kaui=b");
      if (pathname === "/admin_tenants/new") return page("tenant-token");
      if (pathname === "/admin_tenants" && method === "POST") return redirect("/admin_tenants/1");
      throw new Error(`unexpected ${method} ${pathname}`);
    });
  }

  const calls = () =>
    fetchMock.mock.calls.map(([url, init]) => ({
      method: init?.method ?? "GET",
      path: new URL(String(url)).pathname,
      headers: (init?.headers ?? {}) as Record<string, string>,
      form: init?.body ? Object.fromEntries(new URLSearchParams(String(init.body))) : undefined,
    }));

  beforeEach(() => {
    fetchMock.mockReset();
    settings.KAUI_URL = "http://kaui.test:9090";
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is enabled only when KAUI_URL is set", () => {
    expect(client.enabled).toBe(true);
    settings.KAUI_URL = undefined;
    expect(new KauiClient(config).enabled).toBe(false);
  });

  it("signs in, then posts the Add Tenant form with the tenant's name, key and secret", async () => {
    happyKaui();

    await client.addTenant(tenant);

    const [loginPage, login, tenantPage, add] = calls();
    expect([loginPage?.path, login?.path, tenantPage?.path, add?.path]).toEqual([
      "/users/sign_in",
      "/users/sign_in",
      "/admin_tenants/new",
      "/admin_tenants",
    ]);
    expect(login?.form).toEqual({
      authenticity_token: "login-token",
      "user[kb_username]": "admin",
      "user[password]": "secret",
    });
    expect(add?.form).toEqual({
      authenticity_token: "tenant-token",
      "tenant[name]": "Acme Inc.",
      "tenant[api_key]": "lb_abc",
      "tenant[api_secret]": "s3cret/+=",
    });
  });

  it("carries the session cookie forward, using the newest one after sign-in", async () => {
    happyKaui();

    await client.addTenant(tenant);

    const [loginPage, login, tenantPage, add] = calls();
    expect(loginPage?.headers.Cookie).toBeUndefined();
    expect(login?.headers.Cookie).toBe("_kaui=a");
    expect(tenantPage?.headers.Cookie).toBe("_kaui=b");
    expect(add?.headers.Cookie).toBe("_kaui=b");
  });

  it("throws when Kaui rejects the login, without posting the tenant", async () => {
    fetchMock.mockImplementation(async (input, init) => {
      const { pathname } = new URL(String(input));
      if (pathname === "/users/sign_in" && (init?.method ?? "GET") === "GET") return page("t");
      // A failed Devise login re-renders the form (or redirects back to it) instead of redirecting on.
      return redirect("/users/sign_in");
    });

    await expect(client.addTenant(tenant)).rejects.toThrow(KauiError);
    expect(calls().some((call) => call.path === "/admin_tenants")).toBe(false);
  });

  it("throws when a page has no CSRF token", async () => {
    fetchMock.mockResolvedValue(new Response("<html>maintenance</html>", { status: 200 }));

    await expect(client.addTenant(tenant)).rejects.toThrow(KauiError);
  });

  it("throws when Kaui answers the tenant form with anything but a redirect", async () => {
    happyKaui();
    const happy = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (input, init) => {
      const { pathname } = new URL(String(input));
      if (pathname === "/admin_tenants" && init?.method === "POST") {
        return new Response("<div>did not match the expected credentials</div>", { status: 200 });
      }
      return happy?.(input, init) as Promise<Response>;
    });

    await expect(client.addTenant(tenant)).rejects.toThrow(KauiError);
  });

  it("refuses to run when KAUI_URL is not configured", async () => {
    settings.KAUI_URL = undefined;

    await expect(new KauiClient(config).addTenant(tenant)).rejects.toThrow(KauiError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
