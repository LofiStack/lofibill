import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";

import { KauiError } from "./kaui.error.js";

export interface KauiTenant {
  name: string;
  apiKey: string;
  apiSecret: string;
}

/**
 * Registers tenants in Kaui, Kill Bill's admin UI. Kaui lists only the tenants in its own table (it
 * can't read Kill Bill's, whose secrets are encrypted), and it has no API for adding one, so this
 * does what a person does in the browser: sign in, then submit the "Add tenant" form. Kaui sees the
 * tenant already exists in Kill Bill and just saves its key and secret.
 */
@Injectable()
export class KauiClient {
  private readonly baseUrl: string | undefined;
  private readonly username: string;
  private readonly password: string;
  private readonly timeoutMs: number;

  constructor(config: ConfigService<Env, true>) {
    this.baseUrl = config.get("KAUI_URL", { infer: true });
    this.username = config.get("KAUI_USERNAME", { infer: true });
    this.password = config.get("KAUI_PASSWORD", { infer: true });
    this.timeoutMs = config.get("KILLBILL_TIMEOUT_MS", { infer: true });
  }

  /** Kaui is optional: with no `KAUI_URL` nothing is registered there. */
  get enabled(): boolean {
    return this.baseUrl !== undefined;
  }

  /** Throws `KauiError` when Kaui refuses a step; network failures and timeouts propagate from `fetch`. */
  async addTenant({ name, apiKey, apiSecret }: KauiTenant): Promise<void> {
    const session = new KauiSession(this.requireBaseUrl(), this.timeoutMs);

    const loginPage = await session.get("/users/sign_in");
    const login = await session.post("/users/sign_in", {
      authenticity_token: csrfToken(loginPage),
      "user[kb_username]": this.username,
      "user[password]": this.password,
    });
    // Devise redirects on to the app when the login works and back to the form when it doesn't.
    if (!isRedirect(login) || login.location?.includes("/users/sign_in")) {
      throw new KauiError("Kaui rejected the login");
    }

    const tenantPage = await session.get("/admin_tenants/new");
    const added = await session.post("/admin_tenants", {
      authenticity_token: csrfToken(tenantPage),
      "tenant[name]": name,
      "tenant[api_key]": apiKey,
      "tenant[api_secret]": apiSecret,
    });
    // Success redirects to the tenant's page; a validation or credentials error re-renders the form.
    if (!isRedirect(added))
      throw new KauiError(`Kaui did not add the tenant (HTTP ${added.status})`);
  }

  private requireBaseUrl(): string {
    if (!this.baseUrl) throw new KauiError("KAUI_URL is not configured");
    return this.baseUrl;
  }
}

interface KauiResponse {
  status: number;
  location: string | null;
  body: string;
}

const isRedirect = ({ status }: KauiResponse) => status >= 300 && status < 400;

function csrfToken({ body }: KauiResponse): string {
  const token = /name="authenticity_token"[^>]*value="([^"]+)"/.exec(body)?.[1];
  if (!token) throw new KauiError("Kaui page has no CSRF token");
  return token;
}

/** One browser session: Rails ties the CSRF token to the session cookie, and rotates it at sign-in. */
class KauiSession {
  private readonly cookies = new Map<string, string>();

  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number
  ) {}

  get(path: string): Promise<KauiResponse> {
    return this.send(path, { method: "GET" });
  }

  post(path: string, form: Record<string, string>): Promise<KauiResponse> {
    return this.send(path, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    });
  }

  private async send(
    path: string,
    { headers, ...init }: { method: string; headers?: Record<string, string>; body?: string }
  ): Promise<KauiResponse> {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: { ...headers, ...(cookie && { Cookie: cookie }) },
      // The redirect itself is the signal, so don't follow it.
      redirect: "manual",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    for (const setCookie of response.headers.getSetCookie()) {
      const [pair] = setCookie.split(";");
      const separator = pair?.indexOf("=") ?? -1;
      if (pair && separator > 0)
        this.cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
    return {
      status: response.status,
      location: response.headers.get("location"),
      body: await response.text(),
    };
  }
}
