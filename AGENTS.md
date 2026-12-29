# AGENTS.md

pnpm monorepo (`pnpm@12`, Node >= 22.18, which tsdown needs). All code is ESM TypeScript.

Conventions for commits, TypeScript, API design, testing and security are in `docs/engineering/` (start with its `README.md`). Follow them for any change.

## Layout

- `apps/api`: NestJS 12 API (Vitest). Core features are in `src/modules/<feature>/` (e.g. `src/modules/user`); shared infrastructure (`config`, `logger`, `database`) is in `src/`. Has its own `AGENTS.md` with NestJS-specific guidance; read it before working there.
- `apps/web`: Next.js 16 web app (App Router, Tailwind 4) on :3000. Has its own `AGENTS.md`; read it before working there. Talks to the API with cookie sessions, so the API's `CORS_ORIGINS` must list its origin. Doesn't use `@lofibill/sdk`, which is for tenants' servers. Requests must include credentials (the session cookie).
- `packages/contract` (`@lofibill/contract`): the Zod schemas and constants shared by the API and its clients, with three subpath exports and no root export: `/staff` (routes staff call from the web app with a session cookie), `/sdk` (routes a tenant's app calls with an API key) and `/common` (pieces both use: enum constants, the currency list, `MAX_PAGE_SIZE`). `apps/web` must not import `/sdk` and `packages/sdk` must not import `/staff`; Biome enforces it. Request and response schemas live here and `apps/api/src/modules/*/*.dto.ts` re-exports them, keeping only the row-to-response mappers. The table types in `src/database/types` re-export the enum constants, but migrations keep their own literals. Tests (Vitest) sit beside the code as `*.spec.ts` and are left out of `dist/` by `tsconfig.build.json`. Built with `tsc` to `dist/`, and consumers import the built output, so run `pnpm -F @lofibill/contract build` after changing it (`pnpm build` orders it first).
- `packages/sdk` (`@lofibill/sdk`): typed `fetch` client a tenant's server uses (`plans.list`, `customers.create` and `list`, `subscriptions.create`). Server-side only, ESM, Node >= 20.3, `zod` its only runtime dependency. Built with tsdown, which bundles the contract into `dist/`, so rebuild it after a contract change; building needs Node 22.18+ (tsdown). `pnpm -F @lofibill/sdk check:package` installs the tarball outside the repo (needs the npm registry). Tests use Vitest with a fake `fetch`.
- `packages/typescript-config`, `packages/biome-config`: shared tsconfig bases and Biome base config. Packages extend them by name (`@lofibill/typescript-config/base.json`, `@lofibill/biome-config/base`).
- `zod` is pinned once in the `catalog:` of `pnpm-workspace.yaml`; packages declare `"zod": "catalog:"`. Do the same for any new shared dependency.

## Commands

Run from the repo root.

```bash
pnpm lint            # biome check . (whole repo)
pnpm lint:fix        # biome check --write .
pnpm format          # biome format + prettier for *.md/*.mdx
pnpm typecheck       # pnpm -r typecheck (only packages that define it)
pnpm build           # pnpm -r build
pnpm test            # pnpm -r test

pnpm api <script>    # shortcut for `pnpm -F api <script>`
pnpm api dev         # nest start --watch
pnpm api test src/app.controller.spec.ts   # one test file
pnpm api test -t "root"                    # tests by name
pnpm api test:e2e    # needs `pnpm build` first: one suite imports the built SDK
pnpm api docker:up   # compose stack: postgres :5432, redis :6379 (waits for healthy)
pnpm api build && pnpm api db:migrate   # apply migrations (db:rollback reverts the last one)
pnpm api db:seed     # create the SuperAdmin from SEED_SUPERADMIN_* (needs a build; refuses the default password in production)
```

A tenant has a live API key (`lb_...`) and a sandbox one (`lb_test_...`), each 256 random bits. Only their SHA-256 hashes are stored (`api_key_hash`, `sandbox_api_key_hash`, `modules/tenant/api-key.ts`); the plain keys are returned once by `POST /tenants` and can't be recovered, so a lost key means issuing a new one.

## Tooling conventions

- Biome does linting and formatting for everything except Markdown, which uses Prettier. The only Biome config is the root `biome.json` plus `apps/api/biome.json` (`root: false`, extends the shared base and turns `useImportType` off). Don't add per-package Biome configs unless a package needs overrides.
- The pre-commit hook (husky, then lint-staged) runs `biome check --write` on staged code/JSON/CSS and `prettier --write` on staged Markdown. Fix lint errors instead of bypassing the hook.
- If Biome fails to resolve its config, editors silently ignore your overrides and apply defaults (this once caused unwanted `import type` rewrites). Run `pnpm lint` to see the real error.
- Never `import type` a class that NestJS injects: the constructor type is needed at runtime for dependency injection.

## Authentication and authorization

- Staff sign in with `POST /auth/sign-in` and get an `HttpOnly` session cookie (`__Host-sid`, or `sid` when `SESSION_COOKIE_SECURE=false`), kept in Redis. `GET /auth/me`, `POST /auth/sign-out` and `POST /auth/password` are under `src/modules/auth`. The web app must send requests with `credentials: "include"`.
- Every route needs a session unless it has `@Public()` or `@TenantApi()`, and every route must declare a check: `@Can(Policy, "ability")` or `@Can.Anyone()`. A route with neither answers 403. Who may do what is one table, `PERMISSIONS` in `@lofibill/contract/staff` (`permissions.ts`), shared with the web app. The policy classes in `src/modules/auth/policies/policies.ts` (one per resource) only call `can()`; add a rule in the table, then the action to its policy. Web components use `useCan(resource, action)`, never a role check. Roles are read from the user row on every request, never from the session.
- Passwords follow one Zod schema, `packages/contract/src/staff/password.ts` (8 to 128 characters, upper, lower and special character, not a common password, no email name). Use it wherever a password is set, never at sign-in.
- Sign-in and password change are limited to 5 a minute, `@TenantApi()` routes to 600 and everything else to 100, counted per tenant or staff user, else per IP. The counts are in process memory. `RATE_LIMIT_ENABLED=false` is for tests only.
- A tenant's server sends `Authorization: Bearer lb_...` (`ApiKeyAuth`, provider order 1, on `@TenantApi()` routes). The principal is `UserPublic | TenantPrincipal` (`auth.types.ts`). Sandbox keys get 401 `sandbox keys are not supported yet`: nothing separates sandbox data. Staff policies deny a key (403), but a staff `@Can.Anyone()` route also needs `@Authenticate({ providers: [SessionAuth] })`, or a key gets in.
- e2e tests sign in through `test/helpers/staff.ts` (`signInAs(app, role)` returns a signed-in supertest agent).

## Pricing plans and entitlements

- `src/modules/feature` is a tenant's feature catalog. `src/modules/plan` holds plans and their entitlements (`plan_feature`, owned by the plan module). Both are archived, never deleted, and every query is scoped by `tenant_id`. The design and its future parts (usage, the check API and the SDK guard) are in `docs/plan/pricing-plan.md`.
- A feature is a `flag`, a `quota` (resets each `reset_period`) or a `capacity` (never resets). Default deny: a feature with no entitlement row is not included. Which `limit_value`, `reset_period` and `enforcement` fit each type is in `validateEntitlementTerms` (`plan/entitlement.ts`); the database can't check it, so every write of an entitlement goes through it. `evaluateEntitlement` in the same file is the pure allow or deny rule the future check endpoint will call.
- `plan_feature.tenant_id` is in composite foreign keys to `plan(tenant_id, id)` and `feature(tenant_id, id)`, so Postgres stops a plan from granting another tenant's feature.
- Postgres `bigint` columns come back as numbers (the pool's `int8` parser in `src/database/type-parsers.ts`), so type them as `number` in `types/*.table.ts`.
- Prices are integers in minor units. `packages/contract/src/common/currencies.ts` is the ISO 4217 list with exponents; validate currencies against it, not `Intl`.

## Tenant API and subscriptions

- `GET /v1/plans` (active plans with entitlements), `POST` and `GET /v1/customers`, and `POST /v1/subscriptions` are called by a tenant's own server through `@lofibill/sdk`. Mark such a controller `@TenantApi()` (`modules/auth/tenant-api.decorator.ts`): API key only, and every query scoped by the principal's `tenantId`. Responses omit `tenant_id`.
- A **customer** is an account. Only these routes and their schemas say customer (`customer_id`); tables, modules and sync entities say account.
- A subscription copies the plan's price terms and entitlements when it starts (`subscription`, `subscription_entitlement`), so later plan edits don't change it. No current period is stored, and the status (`Trialing`, `Active`, `Canceled`) is derived when mapping. Nothing cancels one yet.
- One live (`canceled_at is null`) subscription per customer. `POST /v1/subscriptions` requires `Idempotency-Key`: the same key and body returns the original, a different body is 409. A closed customer, an archived plan or a currency mismatch is 409; an unknown or another tenant's id is 404.

## Flexprice sync

- Each tenant's features, accounts, plans (with price and entitlements) and subscriptions are pushed to its own Flexprice tenant, whose key staff paste in (`PUT /v1/tenants/:tenantId/flexprice/api-key`, stored encrypted). Off unless `FLEXPRICE_SYNC_ENABLED=true`.
- Postgres is the truth: one `flexprice_sync` row per entity (`src/modules/flexprice-sync`). The write path calls `markDirty` inside its transaction and `dispatch` after the commit.
- A BullMQ worker (`src/modules/flexprice`, `FlexpriceSyncRunner`) claims the row and runs the entity type's `Syncer`. A sweeper re-dispatches due rows every 15 seconds, so a lost job or a flushed Redis only delays a sync.
- Retries and backoff live in Postgres (`attempts`, `next_attempt_at`), not in BullMQ. Auth and validation errors fail the row; staff retry it, and saving a key requeues the tenant's rows. A row whose parent (feature, plan or account) has failed fails too, and is requeued when that parent syncs.
- Not synced yet: archiving features and plans, closing accounts, usage, invoices and webhooks. Known gaps are in `docs/plan/flexprice-api-notes.md` (Follow-ups and Subscriptions).
- A subscription is pushed once, after its account and plan, billed at the price it started on and as `send_invoice` (Flexprice collects nothing). Its entitlement snapshot is not sent. If the plan's billing period changes before that first push (sync was off, or the tenant had no key for a while), the row fails permanently: Flexprice can override a price's amount but not its period.
- Deploying the release that adds subscription sync: migrate first. With sync enabled, replace all instances without overlap, because an older worker permanently fails `subscription` rows (from this release on, a worker puts off types it doesn't know). The same goes for a rollback. To requeue rows an old worker failed:

  ```sql
  update flexprice_sync set status='pending', attempts=0, last_error=null, next_attempt_at=now()
  where status='failed' and last_error like 'No syncer for %';
  ```

- With `FLEXPRICE_AUTO_PROVISION=true` (needs sync on), `POST /tenants` also creates the tenant's Flexprice tenant: it saves a `tenant` sync row in its transaction, and the worker's `TenantSyncer` calls Flexprice's public `POST /auth/signup`, lists `/environments`, makes an API key (`POST /secrets/api/keys`) and stores it encrypted through `FlexpriceService.saveKey`. No admin credential is needed. The tenant row runs without a stored key; every other row still waits for one. The tenant only ever gets lofibill's `lb_` keys, never the Flexprice key. `POST /v1/tenants/:tenantId/flexprice/provision` does it for a tenant that has none, and `.../rotate-key` replaces the key of a tenant lofibill provisioned (new key first, then the old `lofibill-*` keys are deleted).
- Provisioned Flexprice logins are `tenant-<id>@FLEXPRICE_PROVISION_EMAIL_DOMAIN` with a password derived from `FLEXPRICE_KEY_ENCRYPTION_KEY` and the tenant id (`flexprice/provisioning.ts`), so nothing extra is stored. **Back that key up outside the database**: losing it loses every stored Flexprice key and the logins that rotation and crash recovery need. It works against a self-hosted Flexprice with email/password auth only; a Supabase-backed or hosted one may refuse signup. A crash after Flexprice makes a key but before it is saved leaves one unused `lofibill-<attempt>` key behind.
- e2e must run with no dev API running on the same Postgres and Redis: its sync worker would take the e2e jobs.
- A new synced entity needs a `markDirty` in its write path, a `Syncer`, and an entry in `syncers` (`flexprice.module.ts`).
- e2e runs against the compose stack; when 5432 or 6379 are taken, set `POSTGRES_PORT` and `REDIS_PORT` (the e2e config reads them).

## API specifics

- Routes are URI-versioned in `configureApp`: every controller is `/v1/...` by default (`defaultVersion: "1"`), and a breaking change goes in as `@Version("2")` next to the old route. Opt out with `VERSION_NEUTRAL` (only the root sample does). Unversioned paths like `/auth/me` answer 404, and `Location` headers carry the `/v1` prefix. Swagger (`/docs`) is not versioned.
- `src/main.ts` installs a global `StandardSchemaValidationPipe` and calls `setupSwagger` from `src/swagger.ts`. Swagger UI is at `/docs`, the JSON at `/docs-json`.
- Validate input with Zod via `@Body({ schema })`, `@Query({ schema })` and `@Param(name, { schema })`. `@nestjs/swagger` converts Zod 4 schemas on its own (no `zod-openapi` needed).
- A Zod schema only appears under "Schemas" in Swagger if it has `.meta({ id: "Name" })`; otherwise it is inlined. Document responses with `@ApiOkResponse({ standardSchema })`, which also produces `$ref`s.
- `@Post()` returns 201 by default; add `@HttpCode(200)` for POST routes that don't create anything.
