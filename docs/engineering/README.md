# Engineering conventions

Rules for working in this repository. They exist so code, commits and APIs look the same no matter who wrote them. Tooling enforces what it can (Biome, the pre-commit hook, TypeScript `strict`); the rest is for review.

| Document                                                       | Covers                                                   |
| -------------------------------------------------------------- | -------------------------------------------------------- |
| [git-workflow.md](git-workflow.md)                             | Branches, Conventional Commits, pull requests            |
| [typescript.md](typescript.md)                                 | Language, naming, modules, Zod schemas                   |
| [api-design.md](api-design.md)                                 | REST, status codes, errors, pagination, money, OpenAPI   |
| [testing.md](testing.md)                                       | What to test, where tests live, how to run them          |
| [configuration-and-security.md](configuration-and-security.md) | Environment config, secrets, dependencies, data handling |

When a rule here conflicts with a tool's behavior, fix the tool config or the rule, not the code in one place only.
