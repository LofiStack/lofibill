# Testing

Vitest runs all tests. Mocks are `vi.fn()`, not `jest.fn()`.

## What to test

- Cover the behavior you add or change, with focused tests. A bug fix starts with a test that fails for the bug.
- Test behavior through public interfaces (a controller's response, a service's result), not private methods or implementation details.
- Business rules get unit tests. Billing math (proration, rounding, tax, currency) gets table-driven cases including edge cases such as zero, negative, month boundaries and leap days.
- Validation: test that invalid input is rejected with 400, not only that valid input passes.
- Prefer a few end-to-end tests of critical flows over broad e2e suites.

## Layout

- Unit tests sit beside the code as `*.spec.ts`.
- End-to-end tests live in `apps/<app>/test/` as `*.e2e-spec.ts` and exercise the real HTTP app with Supertest.
- Shared test helpers and fixtures go in a `test/` folder, not in production source.

## Quality rules

- Tests are independent and deterministic: no reliance on order, wall-clock time, randomness or the network. Inject or fake the clock and ids.
- Use real infrastructure (a Postgres or Redis container from `compose.yml`) for repository and integration tests; mock only at the edge of the system (payment providers, email).
- No `.only` or `.skip` left in committed code, and no snapshot tests of large objects that nobody reads.
- A flaky test is fixed or deleted, never retried until it passes.

## Commands

```bash
pnpm test                                   # all packages
pnpm api test src/app.controller.spec.ts    # one file
pnpm api test -t "root"                     # by test name
pnpm api test:e2e                           # end-to-end
```
