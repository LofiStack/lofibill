# Plan: authentication and authorization

Status: draft, nothing built yet. Uses the first-party `@nestjs/authentication` (installed, 0.1.8) and `@nestjs/authorization` (not installed yet).

## Scope

**In:** staff sign-in from the Next.js web app (cookie sessions), role-based authorization on every existing route, and the seam where API keys plug in later.

**Out, now and later:** MFA, magic links, OIDC. **Out for now:** API keys and the consumer layer (you will build them later), password reset and email verification (both need email), JWE or bearer JWTs.

## Two layers, one mechanism

The package asks registered providers in `order`, and the first one that returns a principal wins. That gives the two layers without extra machinery:

| Layer    | Who                                       | Credential                 | Provider                                | Order | Status    |
| -------- | ----------------------------------------- | -------------------------- | --------------------------------------- | ----- | --------- |
| Staff    | SuperAdmin, Admin, Viewer via the web app | `HttpOnly` session cookie  | `SessionAuth` (`SessionCookieProvider`) | 0     | this plan |
| Consumer | Tenant's own app via SDK or API           | API key and secret headers | `ApiKeyAuth`                            | 1     | later     |

Decision to make now so the later work doesn't rewrite policies: policies take `user: User`, and the consumer layer will need its own principal (a tenant, not a staff user). Keep `AuthenticationTypes["user"]` as `User` for this plan. When API keys arrive, widen it to a discriminated union (`{ kind: "staff", user } | { kind: "api_key", tenantId }`) and update the policies in one pass. Don't pre-build the union now: nothing would use it.

## Design

- **Sessions, not JWTs.** The cookie is opaque and `HttpOnly`, so XSS can't read it, and sign-out, suspension or a password change takes effect at once. No refresh tokens, so `accessToken` and `refreshToken` are not configured. The package has no JWE, and nothing here needs it.
- **Session store in Redis.** The in-memory store refuses to start under `NODE_ENV=production`. Redis is already in `compose.yml` and `REDIS_URL` is already validated. Verify the store interface in the docs before coding (open item 1).
- **Load the user on every request** in `SessionAuth.validate()`. Return `null` unless `status === "Active"`, so a suspended user's sessions die immediately. Roles come from that row, never from the session.
- **Cross-origin.** Next.js (:3000) and the API are different origins, so add the web origin to `session.trustedOrigins` (reuse `CORS_ORIGINS`) and call `app.enableCsrfProtection()`. Cookies need `credentials: "include"` in the web app's fetches. Keeping web and API under one parent domain in production keeps `SameSite=Lax` workable.
- **Deny by default.** Import `AuthenticationModule` before `AuthorizationModule`. Every route that declares no check then answers 403, and the startup log lists them.

## Authorization model (confirmed)

Viewer can read everything and write nothing. Roles already exist in `user.role`: `SuperAdmin`, `Admin`, `Viewer`. Staff are platform-wide (no `tenant_id` on `user`), so there is no per-tenant scoping for staff.

| Resource                                      | Read               | Create / update / close | Delete or manage staff |
| --------------------------------------------- | ------------------ | ----------------------- | ---------------------- |
| Tenants                                       | any staff          | SuperAdmin, Admin       | n/a                    |
| Accounts                                      | any staff          | none (SDK only)         | n/a                    |
| Users                                         | any staff          | SuperAdmin              | SuperAdmin             |
| Own profile (`GET /auth/me`, change password) | any signed-in user | any signed-in user      | n/a                    |

The table above is code: `PERMISSIONS` in `packages/contract/src/staff/permissions.ts`, with `can(user, resource, action)`. The API has one small policy class per resource (`TenantPolicy`, `AccountPolicy`, `FeaturePolicy`, `PlanPolicy`, `UserPolicy` in `modules/auth/policies/policies.ts`) that calls `can()`, and the web app calls the same function through `useCan(resource, action)`. Change a rule in the matrix only; both sides follow.

## Progress

Steps 1 to 10 are built. Remaining gaps, none of them blocking:

- Sign-in is limited per IP only. Credential stuffing against one account from many IPs isn't limited per account yet, and the counts are in process memory (each API instance keeps its own).
- A SuperAdmin can suspend, demote or delete themselves, including the last SuperAdmin. Nothing prevents that yet.
- The `web` app doesn't call the API yet: its sign-in page and cookie forwarding are still to build.

## Steps

1. **Dependencies and config.** Add `@nestjs/authorization` to `apps/api`. Add env vars to `env.schema.ts` and `.env.example` (session lifetime, cookie `secure` override for local HTTP) and a spec case for them. Per the AGENTS note, pin any shared dependency in the `catalog:` if another package needs it.
2. **Credentials service** in `src/modules/auth/`. `verify(email, password)` uses `PasswordHasher.verify(password, found?.passwordHash)` before deciding, so an unknown email costs the same as a wrong password. Also rejects `Suspended` users with the same generic 401. Rehashes when `needsRehash`. Add `UserRepository.findCredentials(email)`, the only query besides create/update that selects `password`, mirroring `TenantRepository.findCredentials`.
3. **`SessionAuth` provider** (order 0) loading the user via `UserRepository.findById`, and a type augmentation `AuthenticationTypes { user: UserPublic }`.
4. **Auth controller**, `@Public()` where noted:
   - `POST /auth/sign-in` (public, `@HttpCode(200)`): body `{ email, password }`, returns the user without the hash. Same 401 body for every failure.
   - `POST /auth/sign-out` (`@HttpCode(204)`).
   - `GET /auth/me` (`@Can.Anyone()`).
   - `POST /auth/password` (`@Can.Anyone()`, `@HttpCode(204)`): current and new password, then `signOutEverywhere`, then a fresh session for the caller.
5. **Rate limiting** on sign-in and password change, per IP and per email. Needs `@nestjs/throttler`, so check `nestjs-production` and add it.
6. **Wire the modules** in `app.module.ts`: `AuthenticationModule.forRootAsync(...)` with the Redis session store, then `AuthorizationModule.forRoot()`, before the feature modules. Call `enableCsrfProtection()` in `main.ts`.
7. **Policies and route checks.** Add `@Can(...)` to every existing handler in `user`, `tenant` and `account` per the table, and `@Can.Anyone()` on the "own" routes. `@Public()` stays only on `POST /auth/sign-in` and any health route. Add `@ApiCookieAuth()` to protected controllers and `@ApiUnauthorizedResponse` / `@ApiForbiddenResponse` to each route (the engineering docs require every status in OpenAPI).
8. **Seed.** `db:seed` already creates the SuperAdmin from `SEED_SUPERADMIN_*`. Confirm it hashes with the same `PasswordHasher` and sets `status: Active`.
9. **Tests.**
   - Credentials service: unknown email vs wrong password identical, suspended rejected, rehash.
   - Policies: each role against each ability.
   - E2E with Supertest: sign-in sets the cookie, sign-out clears it, a suspended user's existing session gets 401, a Viewer gets 403 on writes, a deleted route set stays closed. Override `PasswordHasher` with a low `logN` for speed.
10. **Docs.** Update `AGENTS.md` (the "Not yet using" notes and the auth section) and the web app's `AGENTS.md` with how the web app must call the API (credentials, origin).

Each step is one commit, in this order, so the API stays working: 1 to 3, then 4 to 6, then 7 (the step that closes the existing routes), then 8 to 10.

## Open items

1. Session store (resolved): implement the package's `SessionStore` (`getSession`, `createSession`, `touchSession`, `deleteSession`, `listUserSessions`, `deleteUserSessions`) on Redis and register it with `AuthenticationStorage.registerSource({ sessions: this })` from a provider constructor. `touchSession` must be conditional (`SET ... XX`). The API has no Redis client yet, so step 6 adds one.
2. The review of the account module found no auth at all. Step 7 closes that, but the account module's routes (`/tenants/:tenantId/accounts`) have no tenant ownership check for staff because staff are platform-wide. That changes when the consumer layer arrives: a key must only reach its own tenant's accounts.

## Password policy

`createUserSchema` currently only requires 8 to 128 characters. NIST SP 800-63B (the usual reference) advises against composition rules such as "one uppercase, one special character": they push people to `Password1!`, which meets every rule and is guessed in seconds. What it recommends instead:

- **Length.** At least 8 characters when MFA is also required, and at least 15 when the password is the only factor. This app has no MFA, so the password is the only factor.
- **Allow long passwords and every character**, spaces and Unicode included, with a maximum of at least 64. The existing 128 is fine.
- **Reject known-bad passwords.** Check against a list of breached and common passwords, and against the user's own email or name.
- **No forced periodic rotation.** Change only on suspected compromise.
- **Hash with a slow, salted hash.** `PasswordHasher` (scrypt) already does this.

**Decided policy:** 8 to 128 characters with at least one lowercase letter, one uppercase letter and one special character, rejected if it is a common password (the bundled list ignores case, surrounding digits and symbols, and look-alikes like `@` for `a`) or contains the user's email name. This follows your choice. Composition rules are weaker than length plus a blocklist, which is why the blocklist is part of it.

The rule lives in one shared Zod schema used by `createUserSchema`, `updateUserSchema` and `POST /auth/password`. It applies at creation and change only, never at sign-in, so passwords set under older rules still work.

**Also decided:** no external service. The whole policy is a Zod schema in the API, with a small common-password list kept in the repo. Nothing is called over the network, and a larger list or the Have I Been Pwned API can be added later without changing the schema's shape.
