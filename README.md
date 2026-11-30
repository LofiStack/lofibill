# Lofibill

A billing and subscription platform, built as a pnpm monorepo.

## Structure

| Path                         | Description                                     |
| ---------------------------- | ----------------------------------------------- |
| `apps/api`                   | NestJS API with Swagger docs and Zod validation |
| `apps/web`                   | Next.js web app (App Router, Tailwind)          |
| `packages/contract`          | Shared Zod schemas and types                    |
| `packages/sdk`               | Typed TypeScript client for the API             |
| `packages/typescript-config` | Shared `tsconfig` bases                         |
| `packages/biome-config`      | Shared Biome lint and format config             |

## Prerequisites

- Node.js 20 or newer
- pnpm 12
- Docker, for the local database and cache

## Getting started

```bash
pnpm install
pnpm api docker:up   # Postgres on :5432, Redis on :6379
pnpm api dev         # API on http://localhost:5000
```

Swagger UI is served at <http://localhost:5000/docs>. The web app runs on <http://localhost:3000> (`pnpm -F web dev`, or `pnpm dev` for everything); that origin is already in the API's `CORS_ORIGINS`.

Kill Bill (billing engine) and Kaui are optional:

```bash
docker compose -f apps/api/compose.yml --profile killbill up -d --wait
```

## Scripts

Run from the repo root.

| Command          | What it does                                |
| ---------------- | ------------------------------------------- |
| `pnpm dev`       | Start every package in watch mode           |
| `pnpm build`     | Build all packages                          |
| `pnpm test`      | Run all tests                               |
| `pnpm typecheck` | Type-check all packages                     |
| `pnpm lint`      | Lint and check formatting with Biome        |
| `pnpm lint:fix`  | Apply Biome fixes                           |
| `pnpm format`    | Format code (Biome) and Markdown (Prettier) |
| `pnpm api <cmd>` | Run a script in `apps/api`                  |

A husky pre-commit hook runs lint-staged to lint and format staged files.
