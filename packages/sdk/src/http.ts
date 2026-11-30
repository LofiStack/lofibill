import type { z } from "zod";

import { LofibillApiError } from "./errors.js";

type HeadersSource = HeadersInit | (() => HeadersInit | Promise<HeadersInit>);

export interface ClientOptions {
  /** Base URL of the API, e.g. `https://api.example.com`. */
  baseUrl: string;
  /** Extra headers on every request, or a function resolved per request (e.g. a bearer token). */
  headers?: HeadersSource;
  /** Set to `"include"` for browser calls that rely on the session cookie across origins. */
  credentials?: RequestCredentials;
  /** Custom `fetch` (tests, retries, tracing). Defaults to the global one. */
  fetch?: typeof fetch;
}

export interface RequestOptions {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  signal?: AbortSignal;
}

export interface Http {
  /** Sends the request and returns the response body parsed with `schema`. */
  request<S extends z.ZodType>(schema: S, options: RequestOptions): Promise<z.output<S>>;
}

export function createHttp(options: ClientOptions): Http {
  const baseUrl = options.baseUrl.endsWith("/") ? options.baseUrl : `${options.baseUrl}/`;
  const doFetch = options.fetch ?? globalThis.fetch;

  return {
    async request(schema, { method, path, query, body, signal }) {
      const url = new URL(path.replace(/^\//, ""), baseUrl);
      for (const [key, value] of Object.entries(query ?? {})) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }

      const headers = new Headers(await resolveHeaders(options.headers));
      headers.set("Accept", "application/json");
      if (body !== undefined) headers.set("Content-Type", "application/json");

      const response = await doFetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: options.credentials,
        signal,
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

async function resolveHeaders(source: HeadersSource | undefined): Promise<HeadersInit> {
  return (typeof source === "function" ? await source() : source) ?? {};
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
