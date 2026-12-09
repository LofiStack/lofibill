# TypeScript

## Language

- `strict` is on and stays on. Don't weaken it per package. Avoid `any`; use `unknown` and narrow it. Avoid non-null assertions (`!`) and `as` casts; where a cast is unavoidable, add a comment saying why.
- Prefer `const`, immutable data and early returns. Don't use enums for new code; use string-literal unions or `z.enum()`.
- Don't swallow errors. Catch only to add context, translate to a domain error, or recover; otherwise let it propagate.

## Modules and imports

- ESM everywhere. Relative imports end in `.js` (`import { X } from "./x.js"`), and `__dirname` doesn't exist (use `import.meta.dirname`).
- In `apps/api`, a file in the same folder is imported relatively (`./user.service.js`). Anything that would need `../` uses the `@/` alias for `src/` instead (`@/config/env.schema.js`), including from `test/`. Never write `../`. The alias is declared in `tsconfig.json`, Vitest resolves it through `tsconfigPaths`, and `nest build` rewrites it to relative paths in `dist/`, so don't add another resolver.
- Use `import type` for types that are only used as types. **Exception:** never `import type` a class NestJS injects through a constructor; the runtime reference is required for dependency injection.
- Import order is handled by Biome's organize-imports; don't hand-sort.
- Cross-package imports go through the package name (`@lofibill/contract`), never by reaching into another package's `src/` or `dist/`.

## Naming

| Thing                      | Style                                       | Example                             |
| -------------------------- | ------------------------------------------- | ----------------------------------- |
| Files and folders          | `kebab-case`                                | `create-invoice.dto.ts`             |
| Classes, types, interfaces | `PascalCase`                                | `InvoiceService`, `CreateInvoice`   |
| Variables, functions       | `camelCase`                                 | `findOpenInvoices`                  |
| Constants                  | `SCREAMING_SNAKE_CASE`                      | `MAX_PAGE_SIZE` (module-level only) |
| Zod schemas                | `camelCase` + `Schema`                      | `createInvoiceSchema`               |
| Schema ids (OpenAPI)       | `PascalCase`, no suffix                     | `.meta({ id: "CreateInvoice" })`    |
| Booleans                   | `is`, `has`, `can` prefix                   | `isPaid`                            |
| API and database fields    | `snake_case`                                | `created_at`, `email_verified`      |
| Database row types         | `<Table>`, `<Table>Insert`, `<Table>Update` | `User`, `UserInsert`, `UserUpdate`  |

Injected dependencies in `apps/api`: name every constructor-injected dependency after its class in camelCase, in full: `private readonly userRepository: UserRepository`, `authService: AuthService`, `databaseService: DatabaseService`, `killBillClient: KillBillClient`, `configService: ConfigService`. Not `users`, `auth`, `db`, `killBill`, `config` or `repo`. The name says what kind of thing it is, and short names such as `users` stay free for a list of users. The same name is used for the mock of that dependency in a test (`userRepository`, not `repo`). Inject the class itself, never `import type` it.

One repository per table, used by its own module's services. Another module goes through that module's service (`TenantService.getKillBillCredentials`), unless the module exports the repository on purpose (`UserModule` does for the auth module).

Nest file suffixes follow the framework: `*.module.ts`, `*.controller.ts`, `*.service.ts`, `*.spec.ts`.

Database types live in `apps/api/src/database/types/<table>.table.ts`, one file per table. It exports the Kysely table interface (`UserTable`) and the row types named `<Table>` (read), `<Table>Insert` (insert) and `<Table>Update`, then the table is added to the `Database` interface in `database.types.ts`. These names are for database rows, and "insert" is the database operation (Kysely's `Insertable`). API request and response schemas keep the verb-first style above (`CreateInvoice`), so `InvoiceInsert` (a row) and `CreateInvoice` (a request body) never mean the same thing.

## Zod schemas

- Zod is the single source of truth for shapes that cross a boundary (request bodies, responses, events). Derive types with `z.infer`; don't write the type separately.
- Schemas shared between apps live in `packages/contract`. Schemas used by one app live next to the feature (`*.dto.ts`).
- Give every schema that appears in an API a `.meta({ id })` so it shows under "Schemas" in Swagger, and use `.meta({ description, example })` for field docs.
- Validate at the edge (controllers, queue consumers, webhooks, env loading) and trust the typed value inside. Don't re-validate in services.

## Code organization

- One feature per folder: module, controller (HTTP only), service (business rules), repository (queries). Controllers don't contain business logic and services don't know about HTTP.
- In `apps/api`, core features live in `src/modules/<feature>/`: a singular, kebab-case folder (`user`, `subscription-plan`) holding the feature's `<feature>.module.ts`, `.controller.ts`, `.service.ts`, `.repository.ts`, `.dto.ts` and their `*.spec.ts`. Register each module in `AppModule`. Routes stay plural (`/users`) even though the folder is singular.
- Code every feature depends on, not a feature itself, stays beside `modules/` as `src/<name>/` (`config`, `logger`, `database`). Features may import from these; they don't import from each other's folders. When a feature needs another's data, it registers that feature's repository in its own module instead of importing the other module.
- Keep functions short and single-purpose. Extract when a function does two things, not before.
- Comments explain why, not what. Delete commented-out code.
