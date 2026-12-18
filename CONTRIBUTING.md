# Contributing to Drift

Thanks for contributing to **Drift**! Please read [`AGENTS.md`](AGENTS.md) and [`docs/STRUCTURE.md`](docs/STRUCTURE.md) before opening a pull request.

## Local Setup

1. Use **Node ≥ 22.23.4** (`.nvmrc`) and install dependencies:
   ```bash
   npm install
   ```
   `npm install` configures `core.hooksPath` to [`.husky`](.husky/pre-commit), enabling the pre-commit check (`npm run check && npm run format:check`, plus `forge lint` when `manifest.yml` is staged).
2. Copy `.env.example` to `.env` if you run seed scripts locally (never commit `.env` or tokens).

## Development Workflow

- Use feature branches (or isolated git worktrees per lane: `git worktree add ../drift-<lane> -b lane-<x>/<topic>`).
- Keep commits focused and imperative (e.g. `Add PR diff reducer [P4.2]`).
- Contract changes (`manifest.yml`, `src/index.ts`, `src/config.ts`, `src/types/**`, `src/llm/schemas.ts`, `src/db/schema.ts`, `checkChange`, and action schemas) belong in small standalone PRs.
- Preserve layering: `handlers -> services -> (atlassian | db | llm | lib)`. Keep `src/lib/` pure without `@forge/*` imports.
- Ensure all tests stay offline (mock `@forge/api`, `@forge/sql`, `@forge/llm`, `@forge/events`).

## Verification Before Pushing

```bash
npm run check         # tsc --noEmit + eslint + vitest
npm run format:check  # prettier check
npm run test:coverage # >= 80% stmts/lines on src/lib and src/services
npm run eval          # offline pipeline evaluation gate
npm run lint:manifest # manifest lint (allows only a pending major-version approval)
```

## Deploying (Maintainers Only)

```bash
npm run deploy
# When new scopes or modules trigger a major upgrade:
npm run deploy:approve   # forge deploy --approve MAJOR_VERSION_RULE
```

