# @lofibill/sdk

Typed TypeScript client for the Lofibill API. Responses are parsed with the Zod schemas from `@lofibill/contract`, so what the client returns matches what the API documents.

```ts
import { createLofibillClient, LofibillApiError } from "@lofibill/sdk";

const lofibill = createLofibillClient({
  baseUrl: "http://localhost:5000",
  headers: async () => ({ Authorization: `Bearer ${await getToken()}` }), // optional
  credentials: "include", // browser calls that rely on the session cookie
});

try {
  await lofibill.health.get();
} catch (error) {
  if (error instanceof LofibillApiError) {
    console.error(error.status, error.body, error.requestId); // quote requestId in bug reports
  }
}
```

A non-2xx answer throws `LofibillApiError`. A 2xx answer that doesn't match the contract throws a `ZodError`.

## Adding an endpoint

1. Add its request and response schemas to `packages/contract`, then `pnpm -F @lofibill/contract build`.
2. Add a resource in `src/<name>.ts` that calls `http.request(schema, { method, path, ... })`, and register it in `createLofibillClient` (`src/index.ts`).
3. Test it in `src/*.spec.ts` with a fake `fetch`; no network.

## Commands

```bash
pnpm -F @lofibill/sdk build       # tsc to dist/
pnpm -F @lofibill/sdk test
pnpm -F @lofibill/sdk typecheck
```
