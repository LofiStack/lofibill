import { z } from "zod";

import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";

import {
  FlexpriceAuthError,
  FlexpriceConflictError,
  FlexpriceRejectedError,
  FlexpriceTransientError,
} from "./flexprice.errors.js";

const TIMEOUT_MS = 10_000;
// A hostile or buggy Retry-After must not park the worker for days.
const MAX_RETRY_AFTER_MS = 60 * 60 * 1000;

const idSchema = z.object({ id: z.string() });
const listSchema = z.object({
  items: z.array(z.object({ id: z.string(), lookup_key: z.string().nullish() })).nullish(),
});
const sessionSchema = z.object({ token: z.string(), tenant_id: z.string() });
const environmentsSchema = z.object({
  environments: z.array(z.object({ id: z.string(), name: z.string(), type: z.string() })),
});
const apiKeyListSchema = z.object({
  items: z.array(z.object({ id: z.string(), name: z.string() })).nullish(),
});
const apiKeyCreatedSchema = z.object({ api_key: z.string().min(1) });
const planEntitlementsSchema = z.object({
  items: z.array(z.object({ id: z.string(), feature_id: z.string() })).nullish(),
});
// Flexprice documents `{ message }`; the brief names `error.message`. Accept both.
const errorBodySchema = z.object({
  message: z.string().optional(),
  error: z.object({ message: z.string().optional() }).optional(),
});

export type FlexpriceId = { id: string };

// Bodies follow docs/plan/flexprice-api-notes.md. Kept loose on purpose: later tasks add fields.
export interface FlexpriceCustomerBody {
  external_id?: string;
  name?: string;
  email?: string;
  address_country?: string;
  metadata?: Record<string, string>;
}
export interface FlexpriceFeatureBody {
  name?: string;
  type?: "boolean" | "metered" | "static";
  lookup_key?: string;
  description?: string;
  meter?: {
    name: string;
    event_name: string;
    aggregation: { type: string; field?: string };
    reset_usage: "BILLING_PERIOD" | "NEVER";
  };
  [field: string]: unknown;
}
export interface FlexpricePlanBody {
  name?: string;
  lookup_key?: string;
  description?: string;
  [field: string]: unknown;
}
export interface FlexpricePriceBody {
  entity_type?: "PLAN";
  entity_id: string;
  type?: "FIXED" | "USAGE";
  billing_model?: string;
  billing_period?: string;
  billing_period_count?: number;
  invoice_cadence?: "ARREAR" | "ADVANCE";
  price_unit_type?: "FIAT";
  amount?: string;
  currency?: string;
  start_date?: string;
  end_date?: string;
  lookup_key?: string;
  [field: string]: unknown;
}
export interface FlexpriceEntitlementBody {
  plan_id?: string;
  feature_id?: string;
  feature_type?: "boolean" | "metered" | "static";
  is_enabled?: boolean;
  usage_limit?: number | null;
  usage_reset_period?: string;
  is_soft_limit?: boolean;
  static_value?: string;
  grant_unlimited?: boolean;
  [field: string]: unknown;
}
export interface FlexpriceSubscriptionBody {
  customer_id: string;
  plan_id: string;
  lookup_key: string;
  currency: string;
  billing_period: string;
  billing_period_count?: number;
  billing_cycle?: "anniversary";
  start_date?: string;
  trial_period_days?: number;
  collection_method?: "send_invoice";
  payment_behavior?: "default_active";
  /** The plan prices to bill. Omitted, every live one is. */
  include_price_ids?: string[];
  override_line_items?: { price_id: string; amount: string }[];
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  const date = Date.parse(header);
  return Number.isNaN(date)
    ? undefined
    : Math.min(Math.max(0, date - Date.now()), MAX_RETRY_AFTER_MS);
}

/** A 2xx or error body we cannot read or shape. Transient: every sync looks up first, so a retry is safe. */
function unreadable(status: number) {
  return new FlexpriceTransientError(`Flexprice returned an unreadable response (${status})`);
}

@Injectable()
export class FlexpriceClient {
  private readonly baseUrl: string;
  /** Swappable in tests; never needs setting in production. */
  fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args);

  constructor(configService: ConfigService<Env, true>) {
    this.baseUrl = configService.get("FLEXPRICE_API_URL", { infer: true }).replace(/\/+$/, "");
  }

  /**
   * `apiKey: null` sends no `x-api-key` (signup and login are public; the rest of the account
   * calls authenticate with `headers`, e.g. a bearer token).
   */
  async request<T = unknown>(
    apiKey: string | null,
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    body?: unknown,
    { parse = true, headers }: { parse?: boolean; headers?: Record<string, string> } = {}
  ): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          ...(apiKey === null ? {} : { "x-api-key": apiKey }),
          "content-type": "application/json",
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      // Only the error name: the message can echo the URL, and must never carry the key or body.
      const name = error instanceof Error ? error.name : "unknown error";
      throw new FlexpriceTransientError(`Flexprice request failed (${name})`);
    }

    const { status } = response;
    // The status is known here, so a delete that succeeded never fails on its body.
    if (response.ok && !parse) return undefined as T;

    let text: string;
    try {
      text = await response.text();
    } catch {
      throw unreadable(status);
    }
    if (response.ok) {
      try {
        return JSON.parse(text) as T;
      } catch {
        throw unreadable(status);
      }
    }

    const detail = this.errorDetail(text);
    const message = `Flexprice responded ${status}${detail ? `: ${detail}` : ""}`;
    if (status === 429 || status >= 500) {
      throw new FlexpriceTransientError(
        message,
        parseRetryAfter(response.headers.get("retry-after"))
      );
    }
    if (status === 401 || status === 403) throw new FlexpriceAuthError(message);
    throw new FlexpriceRejectedError(message, status);
  }

  private errorDetail(text: string): string | undefined {
    try {
      const parsed = errorBodySchema.safeParse(JSON.parse(text));
      return parsed.success ? (parsed.data.error?.message ?? parsed.data.message) : undefined;
    } catch {
      return undefined;
    }
  }

  private async requestId(
    apiKey: string,
    method: "POST" | "PUT",
    path: string,
    body: unknown
  ): Promise<FlexpriceId> {
    return this.parseOrTransient(idSchema, await this.request(apiKey, method, path, body));
  }

  private parseOrTransient<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw unreadable(200);
    return parsed.data;
  }

  private async findByLookupKey(
    apiKey: string,
    method: "GET" | "POST",
    path: string,
    body: unknown,
    lookupKey: string
  ): Promise<FlexpriceId | undefined> {
    const { items } = this.parseOrTransient(
      listSchema,
      await this.request(apiKey, method, path, body)
    );
    // Never trust that the server filter narrowed the list. Pagination is not handled: only the
    // first page (default 50, or the limit sent) is searched.
    const hit = items?.find((item) => item.lookup_key === lookupKey);
    return hit ? { id: hit.id } : undefined;
  }

  /** Creates a Flexprice tenant, its user and a default environment. 409 means the email is taken. */
  async signup(input: { email: string; password: string; tenantName: string }) {
    try {
      return this.session(
        await this.request(null, "POST", "/auth/signup", {
          email: input.email,
          password: input.password,
          tenant_name: input.tenantName,
        })
      );
    } catch (error) {
      if (error instanceof FlexpriceRejectedError && error.status === 409) {
        throw new FlexpriceConflictError(error.message);
      }
      throw error;
    }
  }

  async login(input: { email: string; password: string }) {
    return this.session(await this.request(null, "POST", "/auth/login", input));
  }

  async listEnvironments(token: string) {
    const body = await this.request(null, "GET", "/environments", undefined, {
      headers: { authorization: `Bearer ${token}` },
    });
    return this.parseOrTransient(environmentsSchema, body).environments;
  }

  /** The plain key, which Flexprice shows once. Bound to the environment in the header. */
  async createApiKey(token: string, environmentId: string, name: string): Promise<string> {
    const body = await this.request(
      null,
      "POST",
      "/secrets/api/keys",
      { name, type: "private_key" },
      { headers: { authorization: `Bearer ${token}`, "x-environment-id": environmentId } }
    );
    const parsed = apiKeyCreatedSchema.safeParse(body);
    // Not transient: a retry would mint another key while the first one is lost.
    if (!parsed.success) throw new FlexpriceRejectedError("Flexprice returned no api_key", 502);
    return parsed.data.api_key;
  }

  async listApiKeys(token: string, environmentId: string) {
    const body = await this.request(null, "GET", "/secrets/api/keys", undefined, {
      headers: { authorization: `Bearer ${token}`, "x-environment-id": environmentId },
    });
    const { items } = this.parseOrTransient(apiKeyListSchema, body);
    return (items ?? []).map(({ id, name }) => ({ id, name }));
  }

  /** Revokes the key for good. Flexprice answers 204 with no body. */
  async deleteApiKey(token: string, environmentId: string, keyId: string): Promise<void> {
    await this.request(
      null,
      "DELETE",
      `/secrets/api/keys/${encodeURIComponent(keyId)}`,
      undefined,
      {
        parse: false,
        headers: { authorization: `Bearer ${token}`, "x-environment-id": environmentId },
      }
    );
  }

  private session(body: unknown) {
    const { token, tenant_id } = this.parseOrTransient(sessionSchema, body);
    return { token, tenantId: tenant_id };
  }

  async findCustomer(apiKey: string, externalId: string): Promise<FlexpriceId | undefined> {
    try {
      const found = await this.request(
        apiKey,
        "GET",
        `/customers/external/${encodeURIComponent(externalId)}`
      );
      return this.parseOrTransient(idSchema, found);
    } catch (error) {
      if (error instanceof FlexpriceRejectedError && error.status === 404) return undefined;
      throw error;
    }
  }

  createCustomer(apiKey: string, body: FlexpriceCustomerBody) {
    return this.requestId(apiKey, "POST", "/customers", body);
  }

  updateCustomer(apiKey: string, externalId: string, body: FlexpriceCustomerBody) {
    // Source: router.go `PUT /customers` takes `?external_customer_id=` (not in the Task 1 notes).
    return this.requestId(
      apiKey,
      "PUT",
      `/customers?external_customer_id=${encodeURIComponent(externalId)}`,
      body
    );
  }

  findFeature(apiKey: string, lookupKey: string) {
    return this.findByLookupKey(
      apiKey,
      "POST",
      "/features/search",
      { lookup_key: lookupKey, limit: 100 },
      lookupKey
    );
  }

  createFeature(apiKey: string, body: FlexpriceFeatureBody) {
    return this.requestId(apiKey, "POST", "/features", body);
  }

  updateFeature(apiKey: string, id: string, body: FlexpriceFeatureBody) {
    return this.requestId(apiKey, "PUT", `/features/${encodeURIComponent(id)}`, body);
  }

  findPlan(apiKey: string, lookupKey: string) {
    return this.findByLookupKey(
      apiKey,
      "GET",
      // The highest limit Flexprice takes; a filter it ignores still leaves the key in this page
      // unless the tenant has over 1000 plans.
      `/plans?lookup_key=${encodeURIComponent(lookupKey)}&limit=1000`,
      undefined,
      lookupKey
    );
  }

  createPlan(apiKey: string, body: FlexpricePlanBody) {
    return this.requestId(apiKey, "POST", "/plans", body);
  }

  updatePlan(apiKey: string, id: string, body: FlexpricePlanBody) {
    return this.requestId(apiKey, "PUT", `/plans/${encodeURIComponent(id)}`, body);
  }

  createPrice(apiKey: string, body: FlexpricePriceBody) {
    return this.requestId(apiKey, "POST", "/prices", body);
  }

  /** Terminates the price (sets its end date); Flexprice keeps the row. The body must be JSON. */
  async deletePrice(apiKey: string, id: string): Promise<void> {
    await this.request(apiKey, "DELETE", `/prices/${encodeURIComponent(id)}`, {}, { parse: false });
  }

  createEntitlement(apiKey: string, body: FlexpriceEntitlementBody) {
    return this.requestId(apiKey, "POST", "/entitlements", body);
  }

  updateEntitlement(apiKey: string, id: string, body: FlexpriceEntitlementBody) {
    return this.requestId(apiKey, "PUT", `/entitlements/${encodeURIComponent(id)}`, body);
  }

  findSubscription(apiKey: string, lookupKey: string) {
    return this.findByLookupKey(
      apiKey,
      "POST",
      "/subscriptions/search",
      {
        // Without a status filter Flexprice returns only active ones.
        subscription_status: ["active", "paused", "cancelled", "incomplete", "trialing", "draft"],
        limit: 100,
        filters: [
          {
            field: "lookup_key",
            operator: "eq",
            data_type: "string",
            value: { string: lookupKey },
          },
        ],
      },
      lookupKey
    );
  }

  /** Not idempotent: Flexprice accepts the same `lookup_key` twice, so look it up first. */
  createSubscription(apiKey: string, body: FlexpriceSubscriptionBody) {
    return this.requestId(apiKey, "POST", "/subscriptions", body);
  }

  /**
   * The plan's published entitlements. Flexprice returns them all in one page (a no-limit filter in
   * `GetPlanEntitlements`), so there is no pagination to follow.
   */
  async listPlanEntitlements(
    apiKey: string,
    planId: string
  ): Promise<{ id: string; feature_id: string }[]> {
    const { items } = this.parseOrTransient(
      planEntitlementsSchema,
      await this.request(apiKey, "GET", `/plans/${encodeURIComponent(planId)}/entitlements`)
    );
    return (items ?? []).map(({ id, feature_id }) => ({ id, feature_id }));
  }

  async deleteEntitlement(apiKey: string, id: string): Promise<void> {
    await this.request(apiKey, "DELETE", `/entitlements/${encodeURIComponent(id)}`, undefined, {
      parse: false,
    });
  }
}
