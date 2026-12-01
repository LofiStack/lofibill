# Git workflow

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary`.

- **Types:** `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`.
- **Scope** is the package or app: `api`, `contract`, or omit it for repo-wide changes.
- Summary: imperative mood, lowercase, no trailing period, about 72 characters or less (`feat(api): add greet endpoint`).
- Explain the **why** in the body when it isn't obvious from the diff. Mark breaking changes with `!` (`feat(contract)!: rename plan id`) and a `BREAKING CHANGE:` footer.
- Keep commits small and single-purpose: one logical change, with its tests, that builds and passes on its own. Separate formatting-only changes from behavior changes.
- Never commit secrets, `.env` files, build output or editor settings other than the shared ones in `.vscode/`.

## Hooks

The husky pre-commit hook runs lint-staged (Biome on code, Prettier on Markdown). Don't bypass it with `--no-verify`; fix what it reports.

## Branches and pull requests

- `main` is always releasable.
- Commit on the branch you are already on. Create a new branch only when explicitly asked to, and never on your own initiative, including when you are on `main`. When asked, use a short-lived branch named `type/short-description` (`feat/subscription-plans`, `fix/invoice-rounding`).
- Rebase or merge `main` into your branch before opening a pull request. Don't rewrite history that others have pulled, and never force-push `main`.
- A pull request does one thing, stays small enough to review in one sitting, and describes what changed and why, plus how it was tested.
- Required before merge: lint, typecheck, build and tests pass, and at least one reviewer approves.
- Database or API changes that other code depends on ship together with the code that uses them, or in a backward-compatible order (see [api-design.md](api-design.md)).
