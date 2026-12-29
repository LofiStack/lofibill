import type { z } from "zod";

import { LofibillApiError } from "./errors.js";

export interface ClientOptions {
  /** The tenant's `lb_` API key. Server-side only: never ship it to a browser. */
  apiKey: string;
  /** Base URL of the API without `/v1`, e.g. `https://api.example.com`. */
  baseUrl: string;
  /** Limit for one request, including reading the response. Defaults to 10 seconds. */
  timeoutMs?: number;
  /** Custom `fetch` (tests, retries, tracing). Defaults to the global one. */
  fetch?: typeof fetch;
}

export interface CallOptions {
  signal?: AbortSignal;
}

export interface RequestOptions {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export interface Http {
  /** Sends the request and returns the response body parsed with `schema`. */
  request<S extends z.ZodType>(schema: S, options: RequestOptions): Promise<z.output<S>>;
}

export function createHttp(options: ClientOptions): Http {
  const authorization = authorizationHeader(options.apiKey);
  const timeoutMs = options.timeoutMs ?? 10_000;
  const baseUrl = options.baseUrl.endsWith("/") ? options.baseUrl : `${options.baseUrl}/`;
  const doFetch = options.fetch ?? globalThis.fetch;

  return {
    async request(schema, { method, path, query, body, headers: extra, signal }) {
      const url = new URL(path.replace(/^\//, ""), baseUrl);
      for (const [key, value] of Object.entries(query ?? {})) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }

      const headers = new Headers(extra);
      headers.set("Authorization", authorization);
      headers.set("Accept", "application/json");
      if (body !== undefined) headers.set("Content-Type", "application/json");

      // Also covers reading the body, and its timer doesn't keep the process alive.
      const timeout = AbortSignal.timeout(timeoutMs);
      const response = await doFetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      });

      const parsed = await readJson(response);
      if (!response.ok) {
        throw new LofibillApiError(
          response.status,
          parsed,
          response.headers.get("x-request-id") ?? undefined
        );
      }
      // Throws a ZodError if the API answers with something the contract doesn't describe.
      return schema.parse(parsed);
    },
  };
}

// Checked once, up front: the error `Headers` throws for a bad value repeats it, key and all.
function authorizationHeader(apiKey: string): string {
  if (!apiKey) throw new TypeError("apiKey is required");
  const value = `Bearer ${apiKey}`;
  try {
    new Headers({ Authorization: value });
  } catch {
    throw new TypeError("apiKey has characters that can't be sent in a header");
  }
  return value;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined; // e.g. an HTML error page from a proxy; the status still tells the story
  }
}
