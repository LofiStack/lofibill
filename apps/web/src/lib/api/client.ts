import type { z } from "zod";

import { env } from "@/config/env";

import { ApiError } from "./errors";

/** Every controller is versioned in the API; a breaking change would go under `/v2`. */
const API_VERSION_PREFIX = "/v1";

export interface RequestOptions {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Path after the version prefix, e.g. `/auth/me`. */
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  signal?: AbortSignal;
  /** Extra headers, e.g. to forward the session `cookie` when calling from the server. */
  headers?: HeadersInit;
}

/**
 * Sends the request with the session cookie and returns the body parsed with `schema`. Pass
 * `null` for routes that answer 204 with no body. Non-2xx answers throw an `ApiError`, and a
 * body the contract doesn't describe throws a `ZodError`.
 */
export async function apiRequest<S extends z.ZodType>(
  schema: S,
  options: RequestOptions
): Promise<z.output<S>>;
export async function apiRequest(schema: null, options: RequestOptions): Promise<void>;
export async function apiRequest(
  schema: z.ZodType | null,
  { method, path, query, body, signal, headers: extraHeaders }: RequestOptions
): Promise<unknown> {
  const url = new URL(`${env.NEXT_PUBLIC_API_URL}${API_VERSION_PREFIX}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  const headers = new Headers(extraHeaders);
  headers.set("Accept", "application/json");
  if (body !== undefined) headers.set("Content-Type", "application/json");

  const response = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    // The staff session lives in an HttpOnly cookie on the API's origin.
    credentials: "include",
    signal,
  });

  const parsed = await readJson(response);
  if (!response.ok) {
    throw new ApiError(response.status, parsed, response.headers.get("x-request-id") ?? undefined);
  }
  return schema ? schema.parse(parsed) : undefined;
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
