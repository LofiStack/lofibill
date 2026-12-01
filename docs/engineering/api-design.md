# API design

## Resources and routes

- Field names are `snake_case` in request and response bodies, query parameters, webhook payloads and database columns: the same name in every layer (`email_verified`, `created_at`), so nothing converts between them. Route paths stay kebab-case.
- Plural, lowercase, kebab-case nouns: `/invoices`, `/subscription-plans`. Nest by ownership only when the child can't exist alone: `/customers/{id}/payment-methods`.
- Actions that aren't CRUD are sub-resources or verbs on the resource: `POST /subscriptions/{id}/cancel`.
- Version the API in the URL or by header when a breaking change is unavoidable, and keep the previous version until clients move. Additive changes (new optional fields, new endpoints) don't need a new version.

## Methods and status codes

| Situation                      | Status | Notes                                                         |
| ------------------------------ | ------ | ------------------------------------------------------------- |
| Read                           | 200    |                                                               |
| Create                         | 201    | Return the created resource and a `Location` header           |
| Action that creates nothing    | 200    | Nest's `@Post()` returns 201 by default; add `@HttpCode(200)` |
| Update accepted, no body       | 204    |                                                               |
| Malformed or invalid input     | 400    | Zod validation failures                                       |
| Missing or invalid credentials | 401    |                                                               |
| Authenticated but not allowed  | 403    |                                                               |
| Unknown resource               | 404    |                                                               |
| State conflict, duplicate      | 409    | e.g. canceling an already canceled subscription               |
| Rate limited                   | 429    | Include `Retry-After`                                         |
| Unexpected failure             | 500    | Never leak stack traces or internals                          |

`GET` is safe and idempotent, `PUT` and `DELETE` are idempotent, and `PATCH` is a partial update. Don't mutate state on `GET`.

## Validation and errors

- Validate every body, query and path parameter with a Zod schema (`@Body({ schema })`). Reject unknown fields on write payloads with `z.strictObject()` unless there is a reason not to.
- Errors use one shape across the API. Keep Nest's default (`statusCode`, `message`, `error`) until a documented problem-details format replaces it, then change it everywhere at once.
- Error messages are for developers and don't include secrets or other customers' data. Don't reveal whether an account exists on sign-in or password-reset failures.

## Pagination, filtering, sorting

- Collections are always paginated, with a server-enforced maximum page size. Prefer cursor pagination (`?limit=20&cursor=...`); it stays correct while data changes.
- Filters and sorting go in query parameters with documented, whitelisted fields. Return a stable, deterministic order.

## Billing data rules

- **Money** is an integer in the currency's minor unit (cents) plus an ISO 4217 `currency` code. Never use floating point for amounts.
- **Time** is ISO 8601 in UTC (`2026-12-01T10:30:00Z`). Store timestamps as UTC and convert only for display. Date-only values use `YYYY-MM-DD`.
- **IDs** are opaque strings to clients. Don't expose sequential database ids.
- **Idempotency:** any `POST` that moves money or creates a billable record accepts an `Idempotency-Key` header, and a retry with the same key returns the original result. Webhook handlers must also be idempotent, since providers redeliver events.
- State changes that must not be lost (usage counters, invoices) are written transactionally and are append-only where possible.

## Documentation

- Every route is in OpenAPI: `@ApiOperation` summary, a response for each status the route can return (`@ApiOkResponse({ standardSchema })` and friends), and `@ApiBearerAuth()` on protected controllers.
- Schemas are shared by `$ref` (`.meta({ id })`), not duplicated inline. Check `/docs-json` after changing a route.
- Breaking changes are called out in the pull request and, once the API has consumers, in a changelog.
