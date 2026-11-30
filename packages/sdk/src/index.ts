import { healthResource } from "./health.js";
import { type ClientOptions, createHttp } from "./http.js";

export { LofibillApiError } from "./errors.js";
export type { ClientOptions } from "./http.js";

export function createLofibillClient(options: ClientOptions) {
  const http = createHttp(options);
  return {
    health: healthResource(http),
  };
}

export type LofibillClient = ReturnType<typeof createLofibillClient>;
