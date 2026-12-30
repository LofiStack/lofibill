# Flexprice API notes

Unless a section says it was checked live, it comes from the Flexprice Go source (a local checkout of `github.com/flexprice/flexprice` at `a05dd163`, `Merge pull request #3716`), read from `internal/api/dto`, `internal/types`, `internal/api/router.go`, `internal/errors` and `internal/repository/ent`. What comes from the source is `UNVERIFIED against a live tenant`; only Subscriptions and Tenant provisioning were checked live. The hosted Flexprice may differ from this checkout. Later tasks (5, 7, 9, 10, 11) transcribe these field names, so re-check the items below before relying on them.

Auth: the API key goes in the `x-api-key` header (default of `config.Auth.Header`). Errors are JSON `{ "code", "message", "http_status_code", "details" }` (`internal/errors/dto.go`). List and search responses are `{ "items": [...], "pagination": { "total", "limit", "offset" } }`. Every resource's id is the `id` field in its response.

## Needs live verification

- [ ] Duplicate `POST /customers` (same `external_id`) answers 409 with `code: "already_exists"`.
- [ ] Duplicate `POST /features` and `POST /plans` (same `lookup_key`) answer 409 `already_exists`.
- [ ] `GET /customers/external/{external_id}` answers 404 `not_found` for an unknown id.
- [ ] `GET /plans?lookup_key=` and `POST /features/search` with `lookup_key` filter really filter (not return everything).
- [ ] `DELETE /prices/{id}` needs a JSON body (send `{}`); an empty body may be rejected with 400.
- [ ] A replacement price on the same plan is accepted after the old one has an `end_date`.
- [ ] Whether the hosted service has a rate limiter, and whether 429 carries `Retry-After`.
- [ ] Metered entitlement: "unlimited" via `grant_unlimited: true` versus `usage_limit: null`; whether `usage_reset_period` accepts `DAILY`, `WEEKLY`, `ANNUAL` (the enum says yes).
- [ ] Price `currency` is accepted in lower and upper case.

## Duplicate create

Source: `internal/repository/ent/customer.go`, `plan.go`, `feature.go`; `internal/errors/errors.go`. UNVERIFIED against a live tenant.

- A unique-constraint violation is marked `ErrAlreadyExists`, which maps to **HTTP 409**, body `code: "already_exists"`, `message` is the hint:
  - customer: "A customer with this identifier already exists", `details.external_id`.
  - feature: "A feature with this lookup key already exists", `details.lookup_key`.
  - plan: "Plan with this name already exists" (any constraint error on plan insert, so it also covers a duplicate `lookup_key`).
- Uniqueness is per tenant and environment. For plans and features it only applies to **published** rows with a non-empty `lookup_key`, so an archived or deleted row frees its key. Customer `external_id` is unique too (`Idx_tenant_environment_external_id_unique`).
- Other customer constraint errors are also marked `already_exists`, so do not infer the cause from the status alone.

If still unknown: treat 409 as "exists", then look it up (see Lookups) and adopt it. If the status differs, fall back to "create fails, look up by key, adopt on hit". Do not parse `message`.

## Lookups

Source: `internal/api/router.go`, `internal/types/customer.go`, `feature.go`, `plan.go`, `filter.go`. UNVERIFIED against a live tenant.

- Customer by external id: `GET /customers/external/{external_id}` (same handler as `GET /customers/lookup/{lookup_key}`). Returns the customer object; 404 if absent. There is no `external_customer_id` path; the field is `external_id`.
- Customer update by external id (UNVERIFIED, from `internal/api/router.go` and `v1/customer.go`): `PUT /customers?external_customer_id={external_id}` with the update body; `PUT /customers/{id}` takes the Flexprice id instead. The path-based `/customers/external/...` form is GET only.
- Customer search: `POST /customers/search` with body `{ "external_id": "...", "external_ids": [...], "email": "...", "limit": n }`.
- Feature by lookup key: `POST /features/search` with `{ "lookup_key": "...", "limit": 100 }` (what the client sends; the match is checked client-side). `lookup_keys` (array), `feature_ids`, `meter_ids`, `name_contains` also exist. `GET /features?lookup_key=` takes the same filter as query params. There is no `GET /features/lookup/{key}`.
- Plan by lookup key: `GET /plans?lookup_key=...` or `POST /plans/search` with `{ "lookup_key": "..." }` (`PlanFilter.lookup_key`, a string).
- Price by lookup key: `GET /prices/lookup/{lookup_key}`; `POST /prices/search` too.
- Filter defaults: `limit` is 1 to 1000, default 50; `status` filter exists (`published`, `archived`, `deleted`), so check the default includes what you need.

If still unknown: list with the filter and compare `lookup_key` on every returned item client-side; never trust that the filter narrowed the result.

## Features

Source: `internal/api/dto/feature.go`, `internal/api/dto/meter.go`, `internal/types/feature.go`, `reset_usage.go`, `aggregation.go`. UNVERIFIED against a live tenant.

`POST /features` body (`CreateFeatureRequest`):

| field                                  | notes                                                                 |
| -------------------------------------- | --------------------------------------------------------------------- |
| `name`                                 | required                                                              |
| `type`                                 | required: `boolean`, `metered`, `static` (also `config`, unused here) |
| `lookup_key`                           | optional string                                                       |
| `description`, `metadata` (string map) | optional                                                              |
| `unit_singular`, `unit_plural`         | optional, but must be sent together                                   |
| `meter`                                | required for `metered` unless `meter_id` is given                     |
| `meter_id`                             | alternative to inline `meter`                                         |

Minimum bodies:

- boolean: `{ "name", "type": "boolean", "lookup_key" }`
- static: `{ "name", "type": "static", "lookup_key" }`
- metered: `{ "name", "type": "metered", "lookup_key", "meter": { "name", "event_name", "aggregation": { "type", "field" }, "reset_usage" } }`

`meter` (`CreateMeterRequest`): `name` (required), `event_name` (required), `aggregation` (required), `reset_usage` (required), `filters` (optional).

- `aggregation.type`: `COUNT`, `SUM`, `AVG`, `COUNT_UNIQUE`, `LATEST`, `SUM_WITH_MULTIPLIER`, `MAX`, `WEIGHTED_SUM`. Upper case.
- `aggregation.field`: the key in the event's `properties` to aggregate; needed for everything except `COUNT`. Also optional `expression`, `multiplier`.
- `reset_usage`: `BILLING_PERIOD` or `NEVER`. Upper case.

Response: `id` (feature), `meter_id`, and an expanded `meter` object with its own `id`.

Decided in Task 8: a lofibill quota's meter uses `aggregation: { type: "SUM", field: "value" }`, so usage events must carry `properties.value`.

If still unknown: create the feature, read the response, and fail the sync with a clear error rather than retrying with guessed fields. Which `aggregation.type` fits a lofibill quota is a product choice (`SUM` over a `field`, or `COUNT`).

## Price

Source: `internal/api/dto/price.go` (`CreatePriceRequest`, `Validate`, `ToPrice`), `internal/types/price.go`, `invoice.go`. UNVERIFIED against a live tenant.

`POST /prices`, flat recurring plan price:

```json
{
  "entity_type": "PLAN",
  "entity_id": "<plan id>",
  "type": "FIXED",
  "price_unit_type": "FIAT",
  "billing_model": "FLAT_FEE",
  "billing_period": "MONTHLY",
  "billing_period_count": 1,
  "invoice_cadence": "ADVANCE",
  "amount": "19.99",
  "currency": "usd",
  "trial_period_days": 0,
  "lookup_key": "optional"
}
```

- Required by the validator: `currency` (exactly 3 characters), `entity_type`, `entity_id`, `type`, `price_unit_type`, `billing_period`, `billing_model`, `invoice_cadence`. `price_unit_type` is defaulted to `FIAT` when empty; `billing_period_count` must be at least 1. `amount` is required for `FLAT_FEE` with a fiat unit.
- `amount` is a decimal **string** in major units (`"19.99"`), not minor units. Convert from lofibill's integer minor units using the currency exponent.
- `billing_cadence` is **not** a request field; the server always stores `RECURRING`.
- Enums (all upper case): `entity_type` `PLAN`, `SUBSCRIPTION`, `ADDON`, `PRICE`, `COSTSHEET`; `type` `FIXED`, `USAGE`; `billing_model` `FLAT_FEE`, `PACKAGE`, `TIERED`; `billing_period` `MONTHLY`, `ANNUAL`, `WEEKLY`, `DAILY`, `QUARTERLY`, `HALF_YEARLY`, `ONETIME`; `invoice_cadence` `ARREAR`, `ADVANCE` (ONETIME requires `ADVANCE`). The brief's period list matches except that it lacks `ONETIME`.
- Currency: stored lower case (`strings.ToLower` in `repository/ent/price.go`); the length check does not constrain case. Send lower case to be safe.
- `trial_period_days`: non-negative; above 0 only for `type: FIXED` and a recurring period, else 400.
- `start_date` optional; a `FIXED` price without one is defaulted to `2000-01-01T00:00:00Z`. `end_date` optional and must not precede `start_date`.
- A `USAGE` price additionally needs `meter_id`; it cannot carry `min_quantity`.
- Response: `id`.

If still unknown: send exactly the body above; on a 400 read `message` and `details`, and fail the sync with that text. Do not guess alternative field names.

## Price replacement

Source: `internal/api/v1/price.go` (`DeletePrice`), `internal/ee/service/price.go` (`DeletePrice`, `CreatePrice`), `dto.DeletePriceRequest`. UNVERIFIED against a live tenant.

- `DELETE /prices/{id}` does **not** remove the row. It terminates it by setting `end_date` (default: now, or the body's `end_date`). Success is 200 `{ "message": "price deleted successfully" }`.
- The handler binds a JSON body (`{ "end_date": "<RFC3339>" }`, optional). Send `{}` with `Content-Type: application/json`; an empty body may fail binding with 400.
- Terminating an already ended price is 400 `validation_error` ("price is already terminated"). `end_date` before the price's `start_date` is 400.
- Source shows no rule rejecting a second price on the same plan, currency and period. `CreatePrice` only checks the entity exists. So "terminate the old price, then create the new one" should work. To avoid a gap, give the new price a `start_date` equal to the old one's `end_date`.
- Alternative: `PUT /prices/{id}` (`UpdatePriceRequest`: `amount`, `effective_from`, `lookup_key` ...) versions the price server-side. Not used here; prefer terminate and create.

If still unknown: terminate then create; if the create is rejected as a duplicate, stop the sync as failed and surface the body. Make the two calls resumable (record the old price id before deleting).

## Entitlements

Source: `internal/api/dto/entitlement.go`, `internal/types/entitlement.go`, `internal/api/router.go`. UNVERIFIED against a live tenant.

`POST /entitlements` (`CreateEntitlementRequest`), plan-scoped:

| field                | notes                                                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------- |
| `plan_id`            | the plan; alternatively `entity_type: "PLAN"` plus `entity_id`. One form is required.                    |
| `feature_id`         | required                                                                                                 |
| `feature_type`       | required, must match the feature: `boolean`, `metered`, `static`                                         |
| `is_enabled`         | boolean; forced `true` for `metered` and `static`                                                        |
| `usage_limit`        | `int64` or `null`. Deprecated in favour of `grant_quota`; a metered `usage_limit` is converted on create |
| `usage_reset_period` | `MONTHLY`, `ANNUAL`, `WEEKLY`, `DAILY`, `QUARTERLY`, `HALF_YEARLY`, `NEVER`                              |
| `is_soft_limit`      | boolean                                                                                                  |
| `static_value`       | required (non-empty string) for `static`                                                                 |
| `grant_quota`        | decimal string, the newer way to give a metered allowance                                                |
| `grant_unlimited`    | `true` for no ceiling; cannot be combined with `grant_quota`                                             |

- boolean: `{ "plan_id", "feature_id", "feature_type": "boolean", "is_enabled": true }`.
- static: `{ "plan_id", "feature_id", "feature_type": "static", "static_value": "..." }`.
- metered: `{ "plan_id", "feature_id", "feature_type": "metered", "usage_limit": 1000, "usage_reset_period": "MONTHLY", "is_soft_limit": false }`.
- Unlimited metered: a `usage_limit` of `null` (the field has no `omitempty`) is the legacy reading; the explicit form is `grant_unlimited: true`. The server also has `grant_*` config fields (all-or-nothing); not needed for the plain case.
- Reset periods: the enum has `DAILY`, `WEEKLY` and `ANNUAL` (upper case). That doesn't mean a day, week or year reset is honoured: a derived grant ignores `usage_reset_period` (see below), so lofibill accepts a reset only when it matches the plan's billing period.
- `PUT /entitlements/{id}` (`UpdateEntitlementRequest`): `is_enabled`, `usage_limit`, `usage_reset_period`, `is_soft_limit`, `static_value`, `grant_quota`, `grant_unlimited`; no `plan_id`, `feature_id` or `feature_type`. `DELETE /entitlements/{id}` removes it. `POST /entitlements/search` and `GET /entitlements` list; `GET /plans/{id}/entitlements` lists a plan's.
- Response: `id`.

If still unknown: read the created entitlement's response and compare to what was sent; if `usage_limit: null` does not mean unlimited, use `grant_unlimited: true`.

What lofibill does (Task 11), from the source, UNVERIFIED live:

- Reset periods: a new metered entitlement on an eligible meter is turned into a grant with `grant_duration_unit=subscription_period` (`deriveGrantConfig`, `internal/ee/service/entitlement.go:1052-1071`). The grant code never reads `usage_reset_period` (only the legacy paths in `billing.go` do). So the grant resets once per billing period whatever the enum says. A quota is synced only when its `reset_period` matches the plan's billing period (`billing_cycle` always; `day`/`week`/`month`/`year` only on a daily/weekly/monthly/annual plan). Anything else fails permanently with `unsupported reset period: <value> on a <period> plan`. Revisit by sending an explicit `grant_duration_unit`/`grant_duration_value`.
- Quota change = delete + recreate. The update ignores a null `usage_limit` and leaves a derived grant's quota unchanged, so the syncer can't change a quota's limit or switch it to or from unlimited with an update. When a quota changes, it deletes the entitlement and then creates it again. The entitlement id changes, and for a moment the plan doesn't grant the feature. Subscription entitlements created from the old one may still point at the old id. Subscriptions now sync, and this has not been checked. A changed capacity (static) is updated in place.
- A capacity's soft enforcement is lost: `static` has no soft limit, so switching a capacity between soft and hard sends nothing. An unlimited capacity fails with `unsupported unlimited capacity`, because `static_value` must be non-empty.
- A repeated `DELETE /entitlements/{id}` soft-archives again and answers 2xx. A 404 means it never existed, which the syncer counts as done.
- Duplicate create: `(entity, feature)` is unique among published entitlements, so a second create answers 409 (`ErrAlreadyExists`, `internal/repository/ent/entitlement.go:104-112`). This happens when a create landed but its checkpoint didn't, or when an adopted plan already had the entitlement. The syncer then lists `GET /plans/{id}/entitlements` (`{ items: [{ id, feature_id, ... }] }`, all of them in one page, no pagination) and finds the one with that `feature_id`. It updates a static one, and deletes and recreates a metered one. With no match it rethrows the 409.

Follow-ups:

- Reject an unsupported quota reset or an unlimited capacity when it is written (or show the failed sync to staff). Today the staff API accepts it and only the plan's sync fails, permanently.
- Reject an unsupported billing interval (every 2 weeks, say) when a plan is written. Today the staff API accepts it, and the plan's sync and its subscriptions' fail permanently.
- A change to a plan's interval strands its quotas: a `month` quota on a plan that becomes annual (or a `day` quota whose plan stops being daily) makes the plan's sync fail until the quota is changed too.
- `limit_value` 0 needs live verification on the legacy (non-grant) path: Flexprice's update reads `usage_limit: 0` as "no limit", and a create with 0 may also read as unlimited.
- The key a tenant pastes must belong to the same Flexprice tenant as before. The sync rows hold that tenant's ids (`flexprice_id`, `meta`), so a key for another Flexprice tenant would update ids that don't exist there. Switching tenants needs those reset first, which is not built.
- `last_error` keeps Flexprice's error message verbatim, and staff see it through `GET /v1/tenants/:tenantId/flexprice/sync`. If Flexprice echoes input (an email, a name) in a message, that personal data is stored and shown. Trim or map messages if that proves true.
- A crash after `createPrice` returns but before its checkpoint leaves an unrecorded price, and the retry creates a second one. Give the price a deterministic `lookup_key` and check `GET /prices/lookup/{lookup_key}` before creating to close it.

## Subscriptions

Checked live against the local self-hosted Flexprice (2026-12-24), not against a hosted one.

- `POST /subscriptions` returns 201 with `id`, `subscription_status`, `lookup_key`. It is **not idempotent**: the same `lookup_key` twice makes two subscriptions.
- `POST /subscriptions/search` finds by lookup key with the body below. Without `subscription_status` it returns only active ones.

  ```json
  {
    "subscription_status": [
      "active",
      "paused",
      "cancelled",
      "incomplete",
      "trialing",
      "draft"
    ],
    "limit": 100,
    "filters": [
      {
        "field": "lookup_key",
        "operator": "eq",
        "data_type": "string",
        "value": { "string": "<id>" }
      }
    ]
  }
  ```

- By default every live plan price with a matching currency and period is attached, so two live prices are both billed. `include_price_ids: [id]` attaches one. An ended price id is a 400.
- `override_line_items: [{ price_id, amount }]` bills that amount instead. It works with `trial_period_days` above, below or equal to the price's own trial, and with amount `"0"`.
- An inline `line_items` price is a 400 when the subscription has a trial. Don't use it.
- `collection_method: "send_invoice"` with `payment_behavior: "default_active"` gives `active` (or `trialing`) and a finalized, unpaid invoice. No charge is attempted.
- A backdated `start_date` is accepted and invoices the first period from that date. From its source, the billing job then invoices each elapsed period; that part was not observed.
- Replacing and terminating a plan's price leaves existing subscriptions billed at their signup amount in the next period, with and without `override_line_items` (observed on the local instance, 2026-12-29).
- Automatic renewals need Temporal's search attributes registered. On the local instance `ProcessSubscriptionBillingWorkflow` retries forever with "Namespace default has no mapping defined for search attribute SubscriptionID" (2026-12-29). The attributes are in `internal/temporal/searchattr/search_attributes.go` in the Flexprice repo.

Known ceiling: the syncer searches by lookup key before creating, but if Flexprice commits a create after our 10 second timeout and the retry's search still misses it, a second subscription is created.

Local setup: if another process listens on IPv6 port 8080, `localhost` may reach it instead of Flexprice. Set `FLEXPRICE_API_URL=http://127.0.0.1:8080/v1`.

## Tenant provisioning

Source: `internal/ee/service/auth.go`, `onboarding.go`, `secret.go`, `internal/api/router.go:181-182,698-708`. Checked live against the local self-hosted Flexprice (built-in email/password auth); not against a hosted one.

- No `POST /tenants`. `POST /v1/auth/signup` (public) `{email, password (min 8), tenant_name?}` creates the tenant, a `super_admin` user and one `development` environment ("Sandbox"), and answers 200 `{token, user_id, tenant_id}` with no environment id. A taken email answers 409 `already_exists`; then `POST /v1/auth/login` `{email, password}` returns the same shape.
- `GET /v1/environments` with `Authorization: Bearer <token>` lists the environments.
- `POST /v1/secrets/api/keys` with the bearer token and `X-Environment-ID` `{name, type: "private_key"}` answers 201 `{secret: {id, name, ...}, api_key: "sk_..."}`. The plain key is shown once; only a hash is stored. `GET /v1/secrets/api/keys` lists keys (`{items: [{id, name, ...}]}`) and `DELETE /v1/secrets/api/keys/{id}` revokes one (204).
- No tenant delete endpoint: test runs leave tenants behind. Tenant names are not unique; emails are.
- Not covered: a Supabase-backed Flexprice needs a verified token in signup; a hosted one may disable signup or rate-limit it.

## Rate limits

Source: `internal/errors/errors.go` (`ErrTooManyRequests` maps to 429 `too_many_requests`); `internal/httpclient/logging.go` reads `Retry-After` on responses from other providers. A search of the source found **no inbound rate limiter** and no code that sets a `Retry-After` header. UNVERIFIED against a live tenant; the hosted service may sit behind a gateway that limits.

- Treat 429 and 503 as retryable.
- If a `Retry-After` header is present (seconds or an HTTP date), wait that long; otherwise use exponential backoff with jitter (for example 1s, 2s, 4s, capped at 30s) and a bounded number of attempts.
- Never retry a 4xx other than 429; 409 means "already exists" (see Duplicate create).

If still unknown: the backoff above is safe whether or not the header exists.
