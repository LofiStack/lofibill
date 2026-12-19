# Flexprice Tenant Provisioning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Creating a tenant in lofibill also creates a Flexprice tenant and stores its API key, with no manual paste.

**Architecture:** A new `tenant` entity type in the existing `flexprice_sync` pipeline. `POST /tenants` inserts the tenant and calls `markDirty` in one transaction, then `dispatch`es. A `TenantSyncer` in the BullMQ worker calls Flexprice's public signup, lists environments, creates an API key, encrypts it into `tenant.flexprice_api_key_encrypted`, then requeues the tenant's other rows (the same step the manual `PUT .../flexprice/api-key` does). Retries, backoff and the sweeper come for free. No Flexprice admin credential is needed.

**Tech Stack:** NestJS 12, Kysely/Postgres, BullMQ, Zod 4, Vitest.

**Spec:** this conversation. The Flexprice research is summarised below and was verified live against the local instance (`/Users/hameem/pet/ls-billing/flexprice`). Existing sync design: `AGENTS.md` ("Flexprice sync"), `docs/plan/flexprice-api-notes.md`.

## Flexprice facts this plan relies on (verified live on local Flexprice)

- No `POST /tenants`. A tenant is created by `POST /v1/auth/signup` (public). Body `{email, password(min 8), tenant_name?}`. Response 200 `{token, user_id, tenant_id}`. It also creates one environment ("Sandbox", `development`) but the response omits its id.
- `GET /v1/environments` with `Authorization: Bearer <token>` returns `{environments:[{id,name,type}], total}`.
- `POST /v1/secrets/api/keys` with `Authorization: Bearer <token>` and `X-Environment-ID: <env id>`, body `{name, type:"private_key"}`, returns 201 `{secret:{...}, api_key:"sk_..."}`. The plain key is returned once.
- Duplicate email on signup returns 409 `already_exists`. Then `POST /v1/auth/login` `{email,password}` returns the same `{token,user_id,tenant_id}`.
- Local runs the built-in email/password provider. A Supabase-backed Flexprice needs a verified `token` in signup, which this plan does not support.
- No tenant delete endpoint exists. Test runs leave tenants behind.

## Global Constraints

- ESM TypeScript, relative imports end in `.js`. Never `import type` a class Nest injects.
- Biome lint (`pnpm lint`), Prettier for Markdown. Conventions in `docs/engineering/`.
- Zod and contract changes: run `pnpm -F @lofibill/contract build` afterwards.
- The network call never runs inside a DB transaction. `markDirty` inside the transaction, `dispatch` after commit.
- Postgres is the truth. Retry and backoff live in `flexprice_sync` (`attempts`, `next_attempt_at`), not BullMQ.
- Plain API keys and passwords are never logged or stored unencrypted. Auth and validation errors fail the row.
- Feature is off unless `FLEXPRICE_SYNC_ENABLED=true` and `FLEXPRICE_AUTO_PROVISION=true`.
- Commit per task; commit messages follow `docs/engineering/` (conventional commits, e.g. `feat(api): ...`).

## Review Focus

- A crash after Flexprice signup but before the key is stored: the retry must log in (409 path) and finish, not fail forever.
- A crash after the Flexprice key is created but before it is stored: the retry creates a second key. The first is orphaned (named with the attempt number). Accepted ceiling.
- Staff paste a key by hand while the tenant row is pending: the syncer must not overwrite it.
- `POST /tenants` while Flexprice is down: the tenant is still created (201), the row retries with backoff.
- Account/feature/plan rows created before the key exists stay deferred and run once the key is saved.
- Auto-provision off: `POST /tenants` behaves exactly as today, no `flexprice_sync` row.
- Duplicate lofibill tenant name (409): no sync row is left behind.

---

## File Structure

- `packages/contract/src/common/constants.ts`: add `"tenant"` to `SYNC_ENTITY_TYPES`.
- `apps/api/src/database/migrations/<ts>_allow-tenant-sync-entity.ts` (new): widen the check constraint.
- `apps/api/src/config/env.schema.ts`: two new vars.
- `apps/api/src/modules/flexprice/flexprice.client.ts`: public/bearer request support and four helpers.
- `apps/api/src/modules/flexprice/flexprice.service.ts`: extract `saveKey`.
- `apps/api/src/modules/flexprice/syncers/tenant.syncer.ts` (new) + `.spec.ts`: the provisioning flow.
- `apps/api/src/modules/flexprice/flexprice.module.ts`: register the syncer.
- `apps/api/src/modules/flexprice-sync/flexprice-sync.repository.ts`, `flexprice-sync.runner.ts` (in `modules/flexprice`): let `tenant` rows run without a stored key.
- `apps/api/src/modules/tenant/tenant.service.ts`, `tenant.controller.ts`: transactional create plus `markDirty`/`dispatch`, and a provision route for existing tenants.
- `AGENTS.md`, `docs/plan/flexprice-api-notes.md`: docs.

---

### Task 1: `tenant` sync entity type

**Files:**

- Modify: `packages/contract/src/common/constants.ts:35`
- Create: `apps/api/src/database/migrations/2026-12-19T000000_allow-tenant-sync-entity.ts`
- Test: `apps/api/test/flexprice.e2e-spec.ts` (add one test)

**Interfaces:**

- Produces: `SyncEntityType` now includes `"tenant"` (derived type, used by `markDirty(tenantId, "tenant", tenantId, trx)`).

- [ ] **Step 1: Write the failing e2e test** `"accepts a tenant sync row"`: insert a `flexprice_sync` row with `entity_type: "tenant"`, `entity_id` = a tenant id, via Kysely, and expect no constraint error.
- [ ] **Step 2: Run** `pnpm api test:e2e -t "accepts a tenant sync row"`. Expected: FAIL on the check constraint.
- [ ] **Step 3: Add `"tenant"` to `SYNC_ENTITY_TYPES`**; rebuild the contract.
- [ ] **Step 4: Write the migration**: drop the check constraint from `2026-12-18T000001_create-flexprice-sync-table.ts:28-30` and re-add it as `entity_type in ('account','feature','plan','tenant')`. The down step restores the old list (migrations keep their own literals, per `AGENTS.md`). Use the constraint's real name from that migration.
- [ ] **Step 5: Run** `pnpm -F @lofibill/contract build && pnpm api build && pnpm api db:migrate`, then the test again. Expected: PASS.
- [ ] **Step 6: Commit** `feat(api): allow tenant as a flexprice sync entity`.

### Task 2: Config

**Files:**

- Modify: `apps/api/src/config/env.schema.ts:79-94`, `apps/api/.env.example`
- Test: `apps/api/src/config/env.schema.spec.ts` (extend the `envSchema FLEXPRICE_*` block)

**Interfaces:**

- Produces: `env.FLEXPRICE_AUTO_PROVISION: boolean` (default `false`), `env.FLEXPRICE_PROVISION_EMAIL_DOMAIN: string` (default `"tenants.lofibill.test"`).

- [ ] **Step 1: Write failing tests**: defaults are `false` and `"tenants.lofibill.test"`; `FLEXPRICE_AUTO_PROVISION=true` without `FLEXPRICE_SYNC_ENABLED=true` is rejected (path `FLEXPRICE_AUTO_PROVISION`); with both true and a valid key it parses.
- [ ] **Step 2: Run** `pnpm api test src/config/env.schema.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Add the vars** with `z.stringbool().default(false)` and `z.string().min(3).default(...)`, plus a `.refine` like the existing one at :91. Document both in `.env.example`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): add flexprice auto-provision config`.

### Task 3: Flexprice client: signup, login, environments, API key

**Files:**

- Modify: `apps/api/src/modules/flexprice/flexprice.client.ts` (`request` at :114, helpers near the other typed helpers)
- Test: `apps/api/src/modules/flexprice/flexprice.client.spec.ts` (stub `client.fetchImpl`, as at :20-28)

**Interfaces:**

- Consumes: existing `FlexpriceTransientError`, `FlexpriceAuthError`, `FlexpriceRejectedError` mapping.
- Produces on `FlexpriceClient`:
  - `request<T>(apiKey: string | null, method, path, body?, opts?: { parse?, headers?: Record<string,string> })`: `apiKey === null` sends no `x-api-key`; `headers` are merged in.
  - `signup(input: {email: string; password: string; tenantName: string}): Promise<{token: string; tenantId: string}>`. A 409 throws a new exported `FlexpriceConflictError` (a `FlexpriceRejectedError` subclass with `status = 409`).
  - `login(input: {email: string; password: string}): Promise<{token: string; tenantId: string}>`
  - `listEnvironments(token: string): Promise<Array<{id: string; name: string; type: string}>>`
  - `createApiKey(token: string, environmentId: string, name: string): Promise<string>` (the plain key).

- [ ] **Step 1: Write failing tests** (one per helper) asserting the exact request: signup sends `POST {base}/auth/signup` body `{email,password,tenant_name}` and no `x-api-key`; `listEnvironments` sends `Authorization: Bearer t`; `createApiKey` sends `X-Environment-ID: env_1` and body `{name,type:"private_key"}` and returns `"sk_x"` from `api_key`; a 409 body `{code:"already_exists"}` on signup throws `FlexpriceConflictError`; a 401 on login throws `FlexpriceAuthError`.
- [ ] **Step 2: Run** `pnpm api test src/modules/flexprice/flexprice.client.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the signature change on `request` and the four helpers. The existing helpers keep passing a string key. Responses are validated with Zod and a missing `api_key` throws `FlexpriceRejectedError`.
- [ ] **Step 4: Run** the spec. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): flexprice client signup, login and api key calls`.

### Task 4: Extract `saveKey`

**Files:**

- Modify: `apps/api/src/modules/flexprice/flexprice.service.ts:38-50`
- Test: `apps/api/src/modules/flexprice/flexprice.service.spec.ts` (create if absent, else extend)

**Interfaces:**

- Produces: `FlexpriceService.saveKey(tenantId: string, plainKey: string): Promise<void>`: encrypt, `tenantService.setFlexpriceKey`, then `backfillTenant`, `retryAllFailed`, `makePendingDue`. `connect()` becomes `findOne` (404) plus `saveKey`, with the 503 behaviour unchanged.

- [ ] **Step 1: Write a failing unit test** `"saveKey stores ciphertext and requeues the tenant's rows"` with mocked tenant service and repository (assert call order: set key, then backfill, retry, make due; the stored value is not the plain key).
- [ ] **Step 2: Run** it. Expected: FAIL (`saveKey` undefined).
- [ ] **Step 3: Move the body of `connect()` into `saveKey`** and call it from `connect()`.
- [ ] **Step 4: Run** `pnpm api test src/modules/flexprice` and `pnpm api test:e2e test/flexprice.e2e-spec.ts`. Expected: PASS (the manual PUT flow is unchanged).
- [ ] **Step 5: Commit** `refactor(api): share the key-saved step between manual and automatic connect`.

### Task 5: `TenantSyncer`

**Files:**

- Create: `apps/api/src/modules/flexprice/syncers/tenant.syncer.ts`, `tenant.syncer.spec.ts`
- Modify: `apps/api/src/modules/flexprice/flexprice.module.ts:31-45` (add to `inject` and the `SYNCERS` map under `tenant`)

**Interfaces:**

- Consumes: Task 3 client methods, Task 4 `FlexpriceService.saveKey`, `TenantService.getFlexpriceKey(id)`, `TenantService.findOne(id)` (name), env from Task 2.
- Produces:
  - `derivePassword(encryptionKey: Buffer, tenantId: string): string`: `base64url(HMAC-SHA256(encryptionKey, "flexprice-tenant-password:" + tenantId))`. Deterministic, so a retry can log in again without storing a password.
  - `TenantSyncer.sync(ctx: SyncContext): Promise<SyncResult>`:
    1. If `getFlexpriceKey(tenantId)` is already set (staff pasted one), return `{flexpriceId: "existing-key", meta: {}}` without calling Flexprice.
    2. Email is `tenant-<tenantId>@<FLEXPRICE_PROVISION_EMAIL_DOMAIN>`, password from `derivePassword`.
    3. `signup`; on `FlexpriceConflictError` use `login`.
    4. `listEnvironments(token)`, pick the first with `type === "development"`, else the first. None throws `FlexpriceRejectedError`.
    5. `createApiKey(token, env.id, "lofibill-" + ctx.row.attempts)`, then `saveKey(tenantId, plain)`.
    6. Return `{flexpriceId: flexpriceTenantId, meta: {environment_id: env.id}}`.

- [ ] **Step 1: Write failing tests with a fake client** (pattern of `account.syncer.spec.ts`): happy path (signup, env list, key create, `saveKey` called with the plain key, result `flexpriceId` is the Flexprice tenant id); 409 path (signup conflict, then login, then continues); existing-key path (no client calls, `flexpriceId: "existing-key"`); no environments throws; `derivePassword` is stable for the same inputs and differs per tenant id.
- [ ] **Step 2: Run** `pnpm api test src/modules/flexprice/syncers/tenant.syncer.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `TenantSyncer` and `derivePassword`, and register it in `SYNCERS`.
- [ ] **Step 4: Run** the spec plus `pnpm api typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): add the flexprice tenant syncer`.

### Task 6: Let `tenant` rows run without a stored key

**Files:**

- Modify: `apps/api/src/modules/flexprice-sync/flexprice-sync.repository.ts` (`listDue`), `apps/api/src/modules/flexprice/flexprice-sync.runner.ts:59-100`
- Test: `flexprice-sync.runner.spec.ts` (extend) and `test/flexprice.e2e-spec.ts`

**Interfaces:**

- Consumes/Produces: `listDue` returns due `tenant` rows regardless of key; due rows of other types still require a key. The runner skips the "no key, defer 5 minutes" branch and the decrypt for `entity_type === "tenant"` and passes `apiKey: ""` in `SyncContext`.

- [ ] **Step 1: Write failing tests**: runner with a `tenant` row and no stored key runs `TenantSyncer.sync` (not deferred); with a `feature` row and no key it still defers; e2e: a pending `tenant` row for a keyless tenant appears in `listDue` while a pending `feature` row for the same tenant does not.
- [ ] **Step 2: Run** both. Expected: FAIL.
- [ ] **Step 3: Implement** the two conditions.
- [ ] **Step 4: Run** `pnpm api test src/modules/flexprice && pnpm api test:e2e test/flexprice.e2e-spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): run tenant sync rows before a flexprice key exists`.

### Task 7: Create tenant triggers provisioning; route for existing tenants

**Files:**

- Modify: `apps/api/src/modules/tenant/tenant.service.ts:26-42`, `tenant.controller.ts:49-66`, `apps/api/src/modules/flexprice/flexprice.controller.ts` (new route), `permissions.ts` if a new ability is needed (reuse the existing flexprice write ability).
- Test: `tenant.service.spec.ts`, `test/tenant.e2e-spec.ts`, `test/flexprice.e2e-spec.ts`

**Interfaces:**

- Consumes: `FlexpriceSyncService.markDirty(tenantId, "tenant", tenantId, trx)` and `dispatch(sync)` (as in `plan.service.ts:80-94`), `DatabaseService.withTransaction`, `tenantRepository.insert(row, executor)`.
- Produces:
  - `TenantService.create({name})`: when `FLEXPRICE_AUTO_PROVISION` is true, insert plus `markDirty` in one `withTransaction`, `dispatch` after commit. When false, behaviour is unchanged. Response is unchanged.
  - `POST /v1/tenants/:tenantId/flexprice/provision` (201, `@Can(<flexprice policy>, "write")`): 404 for an unknown tenant, 409 if a key is already stored, otherwise `markDirty` plus `dispatch` and return the tenant's `FlexpriceStatus`.

- [ ] **Step 1: Write failing tests**: unit: with the flag on, `create` calls `markDirty` with the new id inside the transaction and `dispatch` after; with the flag off, neither; duplicate name (409) leaves no `markDirty` call. e2e (stub `app.get(FlexpriceClient).fetchImpl` for signup, environments and key create): `POST /v1/tenants` returns 201, and within a few seconds `GET /v1/tenants/:id/flexprice` shows `connected: true`; the same flow with the stub failing 500 still returns 201 and the sync row stays `pending` with `attempts >= 1`; the provision route returns 409 for a tenant that already has a key.
- [ ] **Step 2: Run** `pnpm api test src/modules/tenant && pnpm api test:e2e test/tenant.e2e-spec.ts test/flexprice.e2e-spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** First check the module graph: `FlexpriceSyncModule` must not import `TenantModule`. If Nest reports a circular dependency, stop and report it instead of adding `forwardRef`.
- [ ] **Step 4: Run** the same commands plus `pnpm lint && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): provision a flexprice tenant when a tenant is created`.

### Task 8: Rotate a provisioned tenant's Flexprice key

**Files:**

- Modify: `apps/api/src/modules/flexprice/flexprice.service.ts`, `flexprice.controller.ts`, `flexprice.client.ts` (add `deleteApiKey`, `listApiKeys`)
- Test: `flexprice.service.spec.ts`, `flexprice.client.spec.ts`, `test/flexprice.e2e-spec.ts`

**Interfaces:**

- Consumes: `derivePassword` (Task 5), client `login`, `listEnvironments`, `createApiKey` (Task 3), `saveKey` (Task 4).
- Produces: client `deleteApiKey(token: string, environmentId: string, keyId: string): Promise<void>` (`DELETE /secrets/api/keys/:id`) and `listApiKeys(token, environmentId): Promise<Array<{id: string; name: string}>>`; `FlexpriceService.rotateKey(tenantId: string): Promise<void>`: login with the derived password, create a new key named `lofibill-rotated-<ISO date>`, `saveKey`, then delete every other key named `lofibill-*`; `POST /v1/tenants/:tenantId/flexprice/rotate-key` (200, `@HttpCode(200)`, same ability as provision). A login 401 (tenant not provisioned by lofibill) maps to 409 "not provisioned by lofibill".

- [ ] **Step 1: Write failing tests**: client `deleteApiKey` sends `DELETE` with Bearer and `X-Environment-ID`; service saves the new key before deleting old ones (assert call order) and never deletes the new one; a login auth error surfaces as 409; e2e with stubbed fetch rotates and `connected` stays true.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** the same tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): rotate a provisioned tenant's flexprice key`.

### Task 9: Live verification and docs

**Files:**

- Modify: `AGENTS.md` ("Flexprice sync" section), `docs/plan/flexprice-api-notes.md` (new "Tenant provisioning" section, tick what was verified), `apps/api/.env.example`

- [ ] **Step 1: Configure** `apps/api/.env` with `FLEXPRICE_AUTO_PROVISION=true`, restart the API (`pnpm api build`, then start on `:5001`).
- [ ] **Step 2: Create a tenant** with `POST /v1/tenants` as the SuperAdmin. Expected within seconds: `GET /v1/tenants/<id>/flexprice` shows `connected: true`; `GET .../flexprice/sync` shows the `tenant` row `synced` with a `flexprice_id`.
- [ ] **Step 3: Create a feature and a plan** under it. Expected: both reach `synced`, and the feature exists in Flexprice (`POST /v1/features/search` with the new key).
- [ ] **Step 4: Failure drill:** stop `flexprice-flexprice-api-1`, create a tenant (still 201, row retries), start it again. Expected: the row syncs on a later sweep.
- [ ] **Step 5: Update the docs**: the feature flag, the signup, environments and key flow, the derived-password and orphaned-key ceilings, that hosted or Supabase-backed Flexprice is unsupported, that tenants created before the flag need `POST .../flexprice/provision`, the `rotate-key` route, and a warning to back up `FLEXPRICE_KEY_ENCRYPTION_KEY` outside the database (losing it breaks stored keys and the derived logins).
- [ ] **Step 6: Run** `pnpm lint && pnpm format && pnpm typecheck && pnpm api test && pnpm api test:e2e`. Expected: PASS.
- [ ] **Step 7: Commit** `docs: document flexprice tenant provisioning`.

---

## Self-review notes

- Spec coverage: create-tenant triggers provisioning (7), key stored encrypted (5, 4), later rows unblock (4, 6), existing tenants (7), off by default (2).
- Names used across tasks: `FlexpriceConflictError`, `saveKey`, `derivePassword`, `TenantSyncer`, `FLEXPRICE_AUTO_PROVISION`, `FLEXPRICE_PROVISION_EMAIL_DOMAIN`. All are defined where first produced.
- Open risk: the Flexprice `signup` on a hosted instance may be disabled or need a Supabase token. This plan targets the self-hosted email/password provider only.
