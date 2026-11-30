import { healthResponseSchema } from "@lofibill/contract";

import type { Http } from "./http.js";

export function healthResource(http: Http) {
  return {
    get: (signal?: AbortSignal) =>
      http.request(healthResponseSchema, { method: "GET", path: "/health", signal }),
  };
}
