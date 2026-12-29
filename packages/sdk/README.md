# @lofibill/sdk

Typed TypeScript client for the Lofibill API, for a tenant's **server**. It holds your secret API key, so never use it in a browser or mobile app. ESM only, Node >= 20.3, and `zod` is its only dependency. It is not published to a registry yet: install the tarball from `pnpm pack`.

```ts
import { createLofibillClient, LofibillApiError } from "@lofibill/sdk";

const lofibill = createLofibillClient({
  apiKey: process.env.LOFIBILL_API_KEY ?? "", // `lb_...`; sandbox keys are not supported yet
  baseUrl: "http://localhost:5000", // without `/v1`
  // timeoutMs: 10_000 is the default
});

export async function checkout(email: string, idempotencyKey: string) {
  const { data: plans } = await lofibill.plans.list(); // active plans, one page
  const plan = plans.find((p) => p.code === "pro");
  if (!plan) throw new Error("No such plan");

  const customer = await lofibill.customers
    .create({ name: "Ada Lovelace", email, currency: plan.currency })
    .catch(async (error) => {
      // 409: you already have a customer with this email, e.g. from an attempt that timed out.
      if (!(error instanceof LofibillApiError) || error.status !== 409) {
        throw error;
      }
      const { data } = await lofibill.customers.list({ email });
      if (!data[0]) throw error;
      return data[0];
    });

  const input = { customer_id: customer.id, plan_id: plan.id };
  return lofibill.subscriptions.create(input, { idempotencyKey });
}
```

**Idempotency keys.** Make one key per checkout, store it before the first attempt, and reuse it on every retry: the same key and input return the original subscription. A new key for a retry answers 409, because a customer can have only one live subscription.

**Errors.** A non-2xx answer throws `LofibillApiError` with `status`, `body` and `requestId` (quote it in bug reports). A 2xx answer that doesn't match the contract throws a `ZodError`. A request that exceeds `timeoutMs` rejects with a `TimeoutError` (early Node 20 releases, seen on 20.3.1, may give `AbortError` if the response body was already arriving). Nothing is retried for you.

Every method also takes a `signal` to abort the request.

## Adding an endpoint

1. Add its request and response schemas to `packages/contract/src/sdk`, then `pnpm -F @lofibill/contract build`. The SDK bundles them, so rebuild it too.
2. Add a resource in `src/<name>.ts` that calls `http.request(schema, { method, path, ... })`, and register it in `createLofibillClient` (`src/index.ts`).
3. Test it in `src/*.spec.ts` with a fake `fetch`; no network.

## Commands

```bash
pnpm -F @lofibill/sdk build          # tsdown to dist/
pnpm -F @lofibill/sdk test
pnpm -F @lofibill/sdk typecheck
pnpm -F @lofibill/sdk check:package  # pack, install elsewhere and type-check; after `pnpm build`
```
