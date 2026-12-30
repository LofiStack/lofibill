# Plan: pricing plans and entitlements

Status: built on `feat/pricing-plans` (steps 1 to 10). Subscriptions and the tenant API (API keys and the SDK) are built too. The check API, SDK guard and usage are still future work.

A pricing plan is something a tenant sells: a price, how often it is billed, and **what the customer may do with it** (feature flags and limits). It is a native feature of our API and lives in Postgres.

An **entitlement** is one right a plan grants: "this plan includes feature X, with these limits". The future guard compares a customer's usage with their entitlements to allow or deny a request.

## Scope

**In (this plan):**

- Pricing plans (price, billing interval, trial, archive).
- A per-tenant **feature catalog** (`feature`).
- Per-plan **entitlements** (`plan_feature`): flag on or off, limit, reset period, hard or soft enforcement.
- A pure function that decides allow or deny from an entitlement and a usage number, so the rules are fixed and tested now, before the guard exists.

**Out, designed for but built later:** subscriptions (an account buying a plan; since built, see below), real-time usage tracking, the entitlement check API and the SDK guard (see "How the future parts plug in"). Also tiered or per-seat pricing, add-ons, several currencies on one plan, and coupons. The existing tenant and account modules are not changed.

## Design decisions

1. **Plans and features belong to a tenant**, and every query is scoped by `tenant_id`. Staff are platform-wide, so any staff role reaches any tenant's data, as with accounts.
2. **Plans and features are archived, never deleted.** Subscriptions and usage history will point at them. An archived plan can't take new subscriptions. An archived feature can't be added to plans, but existing entitlements keep working. Entitlements themselves (`plan_feature` rows) can be removed: they are configuration, not history.
3. **Money is an integer in minor units plus an ISO 4217 code** (`api-design.md`). `amount` is `2900` for USD 29.00.
4. **Billing interval is `billing_interval` plus `interval_count`** (`month` and `3` is quarterly).
5. **Default deny.** A feature with no `plan_feature` row for the plan is not included, so the guard denies it. A tenant has to grant things on purpose.
6. **Three kinds of feature**, because they are tracked differently:

   | `type`     | Meaning                                       | Example                 | Counted how                                                                  |
   | ---------- | --------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------- |
   | `flag`     | On or off, no number                          | `sso`, `custom_domain`  | Not counted                                                                  |
   | `quota`    | An amount consumed over a period that resets  | `api_calls` (per month) | Increments, summed per period, reset at each period start                    |
   | `capacity` | A cap on how many exist at once, never resets | `seats`, `projects`     | The tenant's app reports the current absolute count (`seats = 7`), not +1/−1 |

7. **Snapshot, not live entitlements.** Editing a plan must not change what existing customers bought. A subscription copies the plan's price, interval and entitlements when it starts, so tenants can edit plans freely and existing subscribers keep their terms ("grandfathering", as in Stripe and Chargebee). Moving existing subscribers to a plan's current terms will be an explicit action, never a side effect of an edit. Live reads were rejected: they would make every edit hit every customer and push tenants into "never edit, always create a new plan". Plans are therefore freely editable, with one exception: a subscription that hasn't reached Flexprice yet (sync is off, or the tenant had no key for a while) fails its sync permanently if the plan's billing period changes first.
8. **`bigint` values are numbers in the code.** `limit_value` (and later the usage counters) are `bigint`, which the Postgres driver returns as strings. An `int8` type parser on the app's connection pool (`src/database/type-parsers.ts`, passed to the pool rather than set process-wide) converts them to `number`. It is exact up to 2^53, Zod caps input at safe integers, and a larger value throws instead of losing precision, so the rest of the code never sees strings.
9. **Currencies come from a bundled ISO 4217 list** with each currency's exponent (USD 2, JPY 0, KWD 3), in `packages/contract/src/common/currencies.ts`. `currency` is validated against it, and the exponent is needed for display and for the web form's major-to-minor conversion. Not `Intl`: its decimal counts come from CLDR, which differs from ISO for some currencies (IQD, for example). Restricting currencies per tenant can be added later as a tenant setting without changing plans.
10. **No overage pricing yet.** `soft` enforcement allows usage past the limit and records the overage (useful for upsell or manual billing), but nothing prices it, because nothing creates invoices yet. When invoicing arrives, `plan_feature` gets a nullable `overage_amount` column: an additive change with no API break.
11. **No feature groups.** Plans are flat lists of entitlements, so "why does this customer have X?" always has one answer. Setup is already one call (`POST /plans` takes the whole `features` array). If setup becomes tedious, "copy this plan" is the simpler fix.
12. **No `Idempotency-Key` on plan or feature create.** `api-design.md` requires it for a `POST` that moves money or creates a billable record, and catalog setup does neither. The unique `code` and `key` already make a retried create answer 409 instead of duplicating. `POST /v1/subscriptions` requires one, and usage events will.

## Database

Migrations are `2026-12-05` (plan), `2026-12-06` (feature) and `2026-12-07` (plan_feature), each with its `types/<table>.table.ts` and a line in `Database`.

### `plan`

| Column             | Type          | Null | Notes                                                                                                                                                                                  |
| ------------------ | ------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`               | `uuid`        | no   | PK, `uuidv7()`.                                                                                                                                                                        |
| `tenant_id`        | `uuid`        | no   | FK to `tenant.id`.                                                                                                                                                                     |
| `code`             | `text`        | no   | Slug (`^[a-z0-9]+(-[a-z0-9]+)*$`, max 64), e.g. `pro-monthly`. Immutable. Unique per tenant.                                                                                           |
| `name`             | `text`        | no   | 1 to 120 characters.                                                                                                                                                                   |
| `description`      | `text`        | yes  | Max 1000 characters.                                                                                                                                                                   |
| `currency`         | `text`        | no   | ISO 4217, uppercase. Immutable.                                                                                                                                                        |
| `amount`           | `integer`     | no   | Price per cycle in minor units, `>= 0` (0 is a free plan). Max 2,147,483,647 (Zod rejects more with a 400). Too small for large annual prices in currencies like IDR or VND; accepted. |
| `billing_interval` | `text`        | no   | `day`, `week`, `month` or `year`. Check constraint. (Not `interval`, which is also a Postgres type name.)                                                                              |
| `interval_count`   | `integer`     | no   | Default 1, `>= 1`, max 36 in Zod.                                                                                                                                                      |
| `trial_days`       | `integer`     | no   | Default 0, `>= 0`, max 365 in Zod.                                                                                                                                                     |
| `status`           | `text`        | no   | `Active` or `Archived`, default `Active`.                                                                                                                                              |
| `archived_at`      | `timestamptz` | yes  | Set exactly when `status = 'Archived'` (check constraint).                                                                                                                             |
| `created_at`       | `timestamptz` | no   | Default `now()`.                                                                                                                                                                       |
| `updated_at`       | `timestamptz` | no   | `set_updated_at()` trigger.                                                                                                                                                            |

Constraints: `plan_tenant_id_code_key` unique `(tenant_id, code)`; `plan_tenant_id_id_key` unique `(tenant_id, id)` (the target of the composite foreign key below); checks for code format, uppercase currency, `amount >= 0`, `interval_count >= 1`, `trial_days >= 0`.

### `feature`

The tenant's catalog of things a plan can grant.

| Column        | Type          | Null | Notes                                                                                                                  |
| ------------- | ------------- | ---- | ---------------------------------------------------------------------------------------------------------------------- |
| `id`          | `uuid`        | no   | PK, `uuidv7()`.                                                                                                        |
| `tenant_id`   | `uuid`        | no   | FK to `tenant.id`.                                                                                                     |
| `key`         | `text`        | no   | What the guard and usage events refer to: `^[a-z][a-z0-9_]*$`, max 64, e.g. `api_calls`. Immutable. Unique per tenant. |
| `name`        | `text`        | no   | Display name.                                                                                                          |
| `description` | `text`        | yes  |                                                                                                                        |
| `type`        | `text`        | no   | `flag`, `quota` or `capacity`. Immutable (changing it would change the meaning of every limit). Check constraint.      |
| `unit`        | `text`        | yes  | Display only: `request`, `seat`, `GB`. Null for flags.                                                                 |
| `status`      | `text`        | no   | `Active` or `Archived`. Same rule as `plan` for `archived_at`.                                                         |
| `archived_at` | `timestamptz` | yes  |                                                                                                                        |
| `created_at`  | `timestamptz` | no   |                                                                                                                        |
| `updated_at`  | `timestamptz` | no   | Trigger.                                                                                                               |

Constraints: unique `(tenant_id, key)` and unique `(tenant_id, id)`; check that `unit` is null when `type = 'flag'`.

### `plan_feature`

One row per feature a plan includes. A subscription copies these rows, and the guard will read the copy.

| Column         | Type          | Null | Notes                                                                                                                                      |
| -------------- | ------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`           | `uuid`        | no   | PK, `uuidv7()`.                                                                                                                            |
| `tenant_id`    | `uuid`        | no   | Copied from the plan and feature so the composite foreign keys can enforce they match.                                                     |
| `plan_id`      | `uuid`        | no   | Composite FK `(tenant_id, plan_id)` to `plan(tenant_id, id)`.                                                                              |
| `feature_id`   | `uuid`        | no   | Composite FK `(tenant_id, feature_id)` to `feature(tenant_id, id)`. A plan can never reference another tenant's feature.                   |
| `is_enabled`   | `boolean`     | no   | Default true. Lets a plan list a feature as visibly "not included" for pricing pages. When false, the guard denies it.                     |
| `limit_value`  | `bigint`      | yes  | Max amount (`quota`) or max count (`capacity`). **Null means unlimited.** Must be null for flags. `>= 0` (0 means none).                   |
| `reset_period` | `text`        | no   | `none`, `day`, `week`, `month`, `year` or `billing_cycle`. `billing_cycle` follows the subscription's own period start.                    |
| `enforcement`  | `text`        | yes  | `hard` (deny at the limit) or `soft` (allow and record the overage). **Null for flags**, which have no limit to reach; required otherwise. |
| `created_at`   | `timestamptz` | no   |                                                                                                                                            |
| `updated_at`   | `timestamptz` | no   | Trigger.                                                                                                                                   |

Constraints: unique `(plan_id, feature_id)`. Which values are valid depends on the feature's `type`:

| Feature `type` | `limit_value`              | `reset_period`         | `enforcement`    |
| -------------- | -------------------------- | ---------------------- | ---------------- |
| `flag`         | null                       | `none`                 | null             |
| `quota`        | number or null (unlimited) | anything except `none` | `hard` or `soft` |
| `capacity`     | number or null (unlimited) | `none`                 | `hard` or `soft` |

An unlimited `quota` or `capacity` still keeps `enforcement`, so the behaviour is already set if a later `PUT` adds a limit.

The database checks only what it can see in the row: `limit_value >= 0` and the valid `reset_period` and `enforcement` values. The matrix needs the feature's `type`, which is in another table, so the service enforces it at write time (400 on a mismatch) and the tests cover every cell.

Tenant consistency is enforced by the database through the composite keys, not by service code.

## The allow or deny rule

A pure function in `plan/entitlement.ts`, with no I/O, so the future guard calls it unchanged. The entitlement it receives includes the feature's `type`.

```ts
evaluateEntitlement(entitlement | undefined, { used, requested }) =>
  { allowed: true, remaining: number | null, overage: number }
  | { allowed: false, reason: "not_included" | "disabled" | "limit_reached" }
```

- No entitlement row: `not_included`. `is_enabled = false`: `disabled`.
- Flag: allowed.
- `limit_value = null`: allowed, `remaining = null` (unlimited).
- `used + requested <= limit_value`: allowed, `remaining = limit - used - requested`.
- Over the limit: `hard` gives `limit_reached`. `soft` is allowed with `overage = used + requested - limit`.

Unit tests cover every row of this list, including the boundary (exactly at the limit) and a limit of 0.

## API

All routes are under `/tenants/:tenantId`, use `FeaturePolicy` and `PlanPolicy` (SuperAdmin and Admin write, all staff read), and follow the account module's decorators (`@ApiCookieAuth`, a documented response per status, `snake_case` fields, strict write bodies). Plans and features have no `DELETE`; only entitlements can be removed. An unknown tenant gives 404 on every route (a missing tenant on create would otherwise surface as a foreign-key violation and a 500).

**Features**

| Method and path                            | Ability | Behaviour                                                       |
| ------------------------------------------ | ------- | --------------------------------------------------------------- |
| `POST /features`                           | `write` | Create. 201 with `Location`. 409 on a duplicate `key`.          |
| `GET /features`                            | `read`  | Cursor-paginated. Filters: `status` (default `Active`), `type`. |
| `GET /features/:id`                        | `read`  |                                                                 |
| `PATCH /features/:id`                      | `write` | `name`, `description`, `unit` only. `key` and `type` give 400.  |
| `POST /features/:id/archive`, `/unarchive` | `write` | `@HttpCode(200)`, idempotent.                                   |

**Plans**

| Method and path                         | Ability | Behaviour                                                                                                                                |
| --------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /plans`                           | `write` | Create, with an optional `features` array of entitlements, saved in one transaction. 409 on a duplicate `code`.                          |
| `GET /plans`                            | `read`  | Cursor-paginated. Filters: `status` (default `Active`), `billing_interval`, `currency`. No entitlements in the list.                     |
| `GET /plans/:id`                        | `read`  | The plan with its `features` (each entitlement with the feature's `key`, `name` and `type`).                                             |
| `PATCH /plans/:id`                      | `write` | `name`, `description`, `amount`, `billing_interval`, `interval_count`, `trial_days`. `code` and `currency` give 400. Archived gives 409. |
| `POST /plans/:id/archive`, `/unarchive` | `write` | `@HttpCode(200)`, idempotent.                                                                                                            |

**Plan entitlements**

| Method and path                         | Ability | Behaviour                                                                                                                                                                                                                           |
| --------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUT /plans/:id/features/:featureId`    | `write` | Idempotent upsert of one entitlement (`is_enabled`, `limit_value`, `reset_period`, `enforcement`). Validates the type matrix: 400 on a mismatch, 409 for an archived plan or archived feature, 404 for a feature not in the tenant. |
| `DELETE /plans/:id/features/:featureId` | `write` | Removes the entitlement (the feature is then "not included"). 204, also when it wasn't included. 409 for an archived plan, which is frozen.                                                                                         |

`PlanService.getEntitlements(tenantId, planId)` returns a plan's entitlements keyed by feature `key`. A subscriber's terms are not these but the copy in `subscription_entitlement`.

The one tenant-key route here is `GET /v1/plans`: the key's active plans with their entitlements, cursor-paginated.

## Module layout

Per `docs/engineering/typescript.md`: `apps/api/src/modules/plan/` with module, controller, service, repository, dto, `entitlement.ts` and specs. Features live in their own `apps/api/src/modules/feature/` folder (singular, one repository per table). `PlanService` uses `FeatureService` for feature lookups. The `plan_feature` repository is owned by the plan module. The global `int8` type parser goes in `src/database/`.

## Subscriptions (built)

`POST /v1/subscriptions` (tenant API key, `Idempotency-Key` required) puts a customer (an account) on a plan. It copies the price, currency, interval and trial into `subscription` and the entitlements into `subscription_entitlement`, which has the same columns as `plan_feature` with `subscription_id` for `plan_id`. A customer has one live subscription. Cancel and plan change are not built.

No current period is stored, because nothing in lofibill advances one: a stored period would be wrong after the first renewal. The row keeps `started_at` and `trial_ends_at`, and the status is derived from them and `canceled_at`.

Subscriptions sync to Flexprice (the "Flexprice sync" section of `AGENTS.md`).

## How the future parts plug in

Not built now, but the tables are shaped so they won't need a refactor:

- **Usage** is two tables: `usage_event` (append-only, unique idempotency key per tenant so retries aren't double counted) and `usage_counter` `(subscription_id, feature_id, period_start, used)`.
  - `quota` counters are keyed by period start, so a reset needs no job.
  - `capacity` is the latest absolute count reported by the tenant's app. Our API can't see deletions in the tenant's system, so it never derives the count from +1/−1 events.
  - For real-time speed, the fast path uses Redis counters written through to Postgres. Redis also carries the Flexprice sync queue; usage will sync the same way once it exists.
- **Atomic check and count.** Reading usage, deciding, then counting is a race: two requests at 99,999 of 100,000 would both pass and break a hard limit. The check must reserve atomically: a Redis `INCRBY` (or a Lua script) that increments, compares with the limit, and rolls back when a hard limit is exceeded. `evaluateEntitlement` still makes the decision, on the value returned by that atomic step.

### Where the guard runs

The requests to guard are the ones a tenant's customers send to the **tenant's own backend**, which our API never sees. So the work is split in two: our API decides, and the tenant's backend enforces.

```
End customer ──► Tenant backend ─────────────────► lofibill API
                 SDK guard                         POST /v1/entitlements/check
                 (enforces)                        (decides: atomic step + evaluateEntitlement)
                       ◄──── { allowed, remaining | reason } ────┘
                 allowed: run the route
                 denied:  answer the customer 403 or 429
```

**In `apps/api`: the check API.** This is part of the consumer layer (tenant API keys), not the staff session layer. It has no decorator, because the routes that need guarding are not ours.

| Method and path               | Behaviour                                                                                                                                           |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/entitlements/check` | `{ customer_id, feature, amount, idempotency_key }`. Finds the subscription, loads its entitlement by feature `key`, does the atomic step, decides. |
| `POST /v1/usage`              | Records `quota` usage without a decision (`soft` limits, batched reporting). Same idempotency key.                                                  |
| `PUT /v1/usage/:feature`      | Reports a `capacity` absolute count (`seats = 7`) when it changes in the tenant's system.                                                           |

The check answers **200** whether the request is allowed or not, because the tenant's call itself succeeded. The decision is in the body:

- `{ allowed: true, remaining, overage }`
- `{ allowed: false, reason: "not_included" | "disabled" | "limit_reached", retry_at }`, where `retry_at` is the next period reset for a `quota` and null for a `capacity` (it never resets).

401 and 403 are only for a bad or unauthorized API key, and 404 is for an unknown customer or feature.

**In the tenant's backend: the SDK guard.** `@lofibill/sdk` gets `entitlements.check()`, `usage.record()` and `usage.setCapacity()`, plus thin framework adapters (a Nest `@RequireFeature("api_calls", { amount: 1 })` decorator, an Express middleware) that tenants put on their own routes. An adapter holds no rules. It calls the check and maps the answer to the tenant's response:

- `not_included` or `disabled`: 403.
- `limit_reached` on a `quota`: 429 with `Retry-After` from `retry_at`.
- `limit_reached` on a `capacity`: 403, since retrying later doesn't help.

**Rules for the SDK:**

1. **Server-side only.** It holds the tenant's secret API key, so it never runs in a browser or mobile app, where customers could skip the check or steal the key.
2. **Idempotency.** Every check and usage call sends an idempotency key, so a retry after a timeout is never counted twice (the `usage_event` unique key).
3. **Latency.** Every guarded request adds a round trip to our API. The SDK may cache `flag` results for a short time-to-live, and may batch `soft` `quota` usage asynchronously through `POST /v1/usage`. `hard` limits are always checked synchronously.
4. **When our API is unreachable.** The tenant chooses per feature whether to fail open (allow) or fail closed (deny). Defaults: open for flags and `soft` limits, closed for `hard` limits. This is an SDK option, never hard-coded.
5. **Capacity.** The tenant's app reports the absolute count with `setCapacity` whenever it changes, and calls `check` with `amount: 1` before creating one more.

**Our own routes.** A guard inside `apps/api` would only make sense if lofibill bills its own tenants (for example, a tier that allows 3 plans), with the platform acting as a tenant of itself. That is a separate product decision and not part of this design.

## Steps

Each step is one commit on the current branch.

1. **Plan table.** Migration, `plan.table.ts`, `Database` entry, registration; run `up` and `down` on the compose Postgres.
2. **Feature table**, same.
3. **plan_feature table**, same, including the composite foreign keys, plus the global `int8` type parser. A test proves a plan can't link another tenant's feature.
4. **Entitlement rules.** `entitlement.ts` with the type matrix validator and `evaluateEntitlement`, plus unit tests for every case above.
5. **Currency list and DTOs.** `currencies.ts` (ISO 4217 codes and exponents), then the DTOs for features, plans and entitlements, with schema tests (unknown currency, lowercase currency uppercased as for accounts, amount over the integer maximum).
6. **Repositories** (plan, feature, plan_feature), all scoped by `tenant_id`.
7. **Services.** Feature service; plan service (create with entitlements in one transaction, update, archive, `getEntitlements`, upsert and remove entitlement), with the error mapping (unique violation to 409, unknown tenant to 404, archived plan update to 409). Unit tests with mocked repositories.
8. **Controllers and modules.** Routes, `@Can` checks, OpenAPI; register in `AppModule`; check `/docs-json`.
9. **E2E tests** (Supertest, `signInAs`): a Viewer gets 403 on writes and 200 on reads; an Admin builds a feature catalog, a plan with entitlements and edits them; a flag with a limit or an `enforcement` is 400; a quota with `reset_period: none` is 400; an archived feature can't be added; an unknown tenant is 404; another tenant's plan or feature is 404; the default lists hide archived rows; pagination returns `next_cursor`; `limit_value` comes back as a number.
10. **Docs.** Update `AGENTS.md` (layout, and the entitlement rules in one paragraph).

## Contract and SDK

Request and response schemas live in `@lofibill/contract`: staff routes under `/staff`, tenant-key routes under `/sdk`. The SDK bundles the latter.

## Deferred (decided, built later)

| Item                                       | When                | Change it needs                                      |
| ------------------------------------------ | ------------------- | ---------------------------------------------------- |
| Move subscribers to a plan's current terms | Plan change         | An explicit action, not an edit side effect          |
| Overage pricing                            | Invoicing           | Nullable `plan_feature.overage_amount` (decision 10) |
| Allowed currencies per tenant              | When a tenant asks  | A tenant setting (decision 9)                        |
| Idempotency keys for usage events          | Usage               | Per that feature (decision 12)                       |
| Entitlement check and usage API            | Usage               | `/v1/entitlements/check` and `/v1/usage` routes      |
| SDK guard and framework adapters           | After the check API | `@lofibill/sdk` methods, Nest and Express adapters   |
