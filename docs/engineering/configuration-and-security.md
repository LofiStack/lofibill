# Configuration and security

## Configuration

- Configuration comes from environment variables, read in one place (`@nestjs/config`) and validated with a Zod schema at startup. The app refuses to start if a required variable is missing or malformed.
- Code never reads `process.env` directly outside that module. Pass typed config in.
- Commit a `.env.example` listing every variable with a safe placeholder. Real `.env` files are git-ignored.
- Local defaults (database passwords, Kill Bill API keys in `apps/api/compose.yml`) are development-only. Never reuse them on a shared or production host.

## Secrets

- No secrets, tokens, keys or customer data in the repository, logs, error messages or test fixtures.
- Production secrets live in the deployment platform's secret store and are rotated on a schedule and after any suspected leak.
- Signing secrets meet their minimum length (for example 32 bytes for HS256). Don't pad or hash a short secret to make it fit.

## Authentication and authorization

- Use the first-party `@nestjs/authentication` and `@nestjs/authorization` packages rather than hand-rolled sign-in. Compare credentials in constant time and return the same response for unknown users and wrong passwords.
- Deny by default: routes are protected unless explicitly marked public, and every protected route checks that the caller may act on that specific resource, not just that they are signed in.
- Rate-limit sign-in, password reset and other abuse-prone routes.

## Data handling

- Treat all input as untrusted: validate at the boundary, and use parameterized queries only (the database layer does this; don't build SQL strings).
- Don't log personal data, card data or credentials. Log ids, not payloads. Never store raw card numbers; use the payment provider's tokens.
- Webhooks from external providers are verified by signature before processing.
- Run the API behind HTTPS in any shared environment, with CORS limited to known origins.

## Dependencies

- Add a dependency only when it earns its place; check Nest's first-party packages first.
- Shared versions are declared once in the `catalog:` of `pnpm-workspace.yaml` and referenced as `"catalog:"`.
- Commit `pnpm-lock.yaml`. Review lockfile changes in pull requests, and keep dependencies current rather than letting them age.
- Don't approve install-time build scripts (`allowBuilds`) without a reason; `@scarf/scarf` is set to `false`.
