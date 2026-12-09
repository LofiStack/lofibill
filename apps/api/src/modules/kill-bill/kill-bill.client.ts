import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";

import { KillBillError } from "./kill-bill.error.js";

/** A tenant's own credentials. They're stored with the tenant, so they're passed per call, not configured. */
export interface KillBillTenant {
  apiKey: string;
  apiSecret: string;
}

export type KillBillMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface KillBillRequestOptions {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  /** Omit for admin-level calls such as creating a tenant. */
  tenant?: KillBillTenant;
}

/**
 * Thin HTTP client for the Kill Bill REST API. Every call carries the admin Basic auth and the audit
 * author; tenant-scoped calls add the tenant's key and secret. Transport and status handling live here,
 * so feature services only deal with paths and payloads.
 */
@Injectable()
export class KillBillClient {
  private readonly baseUrl: string;
  private readonly authorization: string;
  private readonly createdBy: string;
  private readonly timeoutMs: number;

  constructor(configService: ConfigService<Env, true>) {
    this.baseUrl = configService.get("KILLBILL_URL", { infer: true });
    this.createdBy = configService.get("KILLBILL_CREATED_BY", { infer: true });
    this.timeoutMs = configService.get("KILLBILL_TIMEOUT_MS", { infer: true });
    const credentials = `${configService.get("KILLBILL_USERNAME", { infer: true })}:${configService.get("KILLBILL_PASSWORD", { infer: true })}`;
    this.authorization = `Basic ${Buffer.from(credentials).toString("base64")}`;
  }

  /**
   * Calls `/1.0/kb<path>` and returns the parsed JSON body, or `undefined` for an empty one (201/204).
   * Throws `KillBillError` for a non-2xx status. Network failures and timeouts propagate as the
   * underlying `fetch` error.
   */
  async request<T = undefined>(
    method: KillBillMethod,
    path: string,
    options: KillBillRequestOptions = {}
  ): Promise<T> {
    const response = await this.send(method, path, options);
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /**
   * POSTs to `/1.0/kb<path>` to create a resource and returns the id Kill Bill gave it. Kill Bill
   * answers a create with 201, an empty body and the new resource's URL in `Location`, and ignores
   * any id sent in the body, so that header is the only place the id appears.
   */
  async create(path: string, options: KillBillRequestOptions = {}): Promise<string> {
    const response = await this.send("POST", path, options);
    const id = response.headers.get("location")?.split("/").filter(Boolean).at(-1);
    if (!id)
      throw new KillBillError(response.status, "Kill Bill did not return the new resource's id");
    return id;
  }

  private async send(
    method: KillBillMethod,
    path: string,
    { body, query, tenant }: KillBillRequestOptions
  ): Promise<Response> {
    const response = await fetch(this.url(`/1.0/kb${path}`, query), {
      method,
      headers: this.headers(body !== undefined, tenant),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new KillBillError(response.status, await errorMessage(response));
    return response;
  }

  /** True when Kill Bill reports itself healthy. Never throws: an unreachable server is just "not healthy". */
  async isHealthy(): Promise<boolean> {
    try {
      const response = await fetch(this.url("/1.0/healthcheck"), {
        headers: { Authorization: this.authorization },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  private url(path: string, query?: KillBillRequestOptions["query"]): string {
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }
    return url.toString();
  }

  private headers(hasBody: boolean, tenant?: KillBillTenant): Record<string, string> {
    return {
      Authorization: this.authorization,
      Accept: "application/json",
      "X-Killbill-CreatedBy": this.createdBy,
      ...(hasBody && { "Content-Type": "application/json" }),
      ...(tenant && {
        "X-Killbill-ApiKey": tenant.apiKey,
        "X-Killbill-ApiSecret": tenant.apiSecret,
      }),
    };
  }
}

/** Kill Bill's error body is `{ message }`. Fall back to the status text so a failure is never blank. */
async function errorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object" && "message" in body && typeof body.message === "string") {
      return body.message;
    }
  } catch {
    // Not JSON (a proxy error page, for instance): use the status text below.
  }
  return response.statusText || `Kill Bill responded with ${response.status}`;
}
