import {
  type CreateSubscription,
  type Subscription,
  subscriptionSchema,
} from "@lofibill/contract/sdk";

import type { CallOptions, Http } from "./http.js";

export function subscriptionsResource(http: Http) {
  return {
    /**
     * `idempotencyKey` identifies this subscription attempt: pass the same one when retrying, and
     * the original subscription is returned instead of an error.
     */
    create: async (
      input: CreateSubscription,
      options: CallOptions & { idempotencyKey: string }
    ): Promise<Subscription> => {
      // `Headers` would send a missing key as "undefined", which unrelated creates would share.
      if (!options?.idempotencyKey?.trim()) throw new TypeError("idempotencyKey is required");
      return http.request(subscriptionSchema, {
        method: "POST",
        path: "/v1/subscriptions",
        body: input,
        headers: { "Idempotency-Key": options.idempotencyKey },
        signal: options.signal,
      });
    },
  };
}
