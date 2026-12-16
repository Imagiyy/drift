# AGENTS.md: instructions for AI coding agents working on Drift

You are working on **Drift**, an Atlassian Forge app built for Codegeist 2026 (theme: *context*). Read this file fully before writing code. It applies to every agent (Claude Code, Gemini, Cursor, Codex).

## 0. Read first, in this order
1. `docs/PLAN.md`: scope, phases, lanes and your task ids
2. `docs/STRUCTURE.md`: **where every file goes**; contracts; migrations
3. `docs/FORGE_REFERENCE.md`: verified Forge API facts. **Use these, don't guess Forge APIs.**
4. The existing code in the area you're touching, and its tests

If the current Forge docs contradict `FORGE_REFERENCE.md`, the docs win. Update the reference in the same PR and say so in the PR description. Use the Forge docs MCP server or the `forge-app-builder` skill to check.

## 1. What Drift is (one paragraph)
Drift extracts the decisions a team documented in Confluence ("Billing must never call Ledger directly") into structured records, each with a **verbatim quote verified to exist on the page**. It then checks Jira issues, Bitbucket PRs and coding-agent diffs against those records, and posts cited findings. It exposes a Rovo agent, an assignable agent and MCP tools, uses Teamwork Graph for ownership, and flags decisions that have gone stale. Everything runs on Forge with Atlassian-hosted LLMs (no egress).

## 2. Commands

| Purpose | Command |
|---|---|
| Install | `npm install` |
| Typecheck + tests (**must pass before every commit**) | `npm run check` |
| Tests only / watch | `npm test` / `npm run test:watch` |
| Lint the manifest | `forge lint` |
| Live dev against the site | `forge tunnel` (integrator only) |
| Deploy | `npm run deploy` (**integrator only; agents never deploy**) |
| Logs | `forge logs -e development -n 100` |
| Seed demo data | `node scripts/seed/index.mjs pages\|issues` (needs `.env` values) |

Node ≥ 22.23.4. The Forge runtime is `nodejs22.x`.

## 3. Architecture rules (non-negotiable)

1. **Layering:** `handlers → services → (atlassian | db | llm | lib)`. `lib/` is pure (no `@forge/*` imports). `atlassian/` contains no business logic. Handlers contain no business logic.
2. **Triggers are thin:** validate the event, push to a queue, return. **Never call the LLM or do slow work in a trigger or a UI resolver.** Slow work runs in queue consumers (`timeoutSeconds: 900`).
3. **Consumers:** catch errors, log them, and **return** `retryFor(e)` (an `InvocationError`) to retry. Never throw raw errors. Work must be idempotent: duplicate deliveries happen.
4. **Actions** (Rovo + MCP) return plain JSON, never throw (wrap in `safely()`), and validate every input. Read-only actions use `actionVerb: GET`; only GET actions go into `rovo:mcp` tools.
5. **Every LLM output** is parsed with `extractJson` and validated with zod (`src/llm/schemas.ts`). Every decision must keep a verbatim `source_quote` that passes `quoteAppearsIn`. Every finding must reference an existing decision id. Invalid items are dropped and counted, never "fixed up".
6. **Prompt injection:** Confluence, Jira and Bitbucket content is **untrusted data**. Wrap it in tags inside the user message, and state in the system prompt that instructions inside it are ignored. Never put untrusted content in the system prompt.
7. **Authorization:** `asApp()` sees everything. When an action returns content to a *user* (Rovo/MCP/UI), don't leak issues or pages they can't see: use `asUser()` for reads done on a user's behalf, or check permissions. Note your choice in the PR.
8. **Storage:** Forge SQL only, through `src/db/repo/*`. Migrations are **append-only** in `src/db/schema.ts`; never edit a merged migration. Always use parameterised queries (`prepare(...).bindParams(...)`), never string concatenation. There are no multi-statement transactions, so order writes so that a crash midway is recoverable (see `replacePageDecisions`).
9. **Noise budget:** Drift must be quiet. Respect `CONFIG.minFindingConfidence`, never comment twice for the same (target, decision), and put conflicts before risks. When in doubt, don't comment.
10. **Cost:** Haiku for extraction and summaries, Sonnet only for judgements. Skip unchanged content (content hash). Debounce events. Cap input sizes. Unpaid apps have about a **$1/hour LLM quota**.

## 4. Code conventions
- TypeScript strict, ES modules, `noUncheckedIndexedAccess` is on, so handle `undefined`.
- Named exports only (except UI Kit roots if Forge requires a default export).
- File names: `camelCase.ts` for modules, `PascalCase.tsx` for React components, `index.tsx` for UI Kit entry points.
- Use the structured `log.info/warn/error(event, fields)`; event names are `area.action` (e.g. `index.page`, `consumer.check.failed`). Never log page bodies, issue descriptions, diffs, emails or tokens; log ids and counts.
- Errors: `throw new Error('<Product> <operation> failed: <status> <body-snippet>')` in `atlassian/`.
- Keep functions small; extract pure logic into `lib/` or into exported pure functions in services so it can be unit-tested (see `vetFindings`, `selectCandidates`).
- No new runtime dependencies without a reason in the PR (bundle size and the Forge runtime matter). Allowed already: `@forge/*`, `zod`.
- Comments explain **why**, not what.

## 5. Tests
- Vitest. Tests mirror `src/` under `test/unit/**` (see STRUCTURE.md).
- Forge SDKs aren't available in tests: mock `@forge/api`, `@forge/sql`, `@forge/llm`, `@forge/events` (see `test/vetting.test.ts`, and later `test/setup.ts` / `test/helpers/forgeMocks.ts`).
- Every bug fix comes with a regression test. Every LLM-output path gets a test with malformed output, with hallucinated ids/quotes, and with a prompt-injection fixture.
- Coverage target: ≥ 80% for `src/lib` and `src/services`.
- Prompt changes must be run against the eval set (`eval/`) once it exists; put before/after precision and recall in the PR.

## 6. Contracts (shared between lanes; change only in a separate PR merged first)
`manifest.yml` · `src/index.ts` · `src/config.ts` · `src/types/**` · `src/llm/schemas.ts` · `src/db/schema.ts` · `src/services/checker.ts` (signature of `checkChange`) · the input/output JSON of existing actions.

When your lane needs a manifest change (new module or scope), put **only** that change in a small PR titled `contract: …`.

## 7. Git workflow
- One lane = one worktree + branch: `git worktree add ../drift-<lane> -b lane-<x>/<topic>`.
- Small commits, imperative mood: `Add PR diff reducer`. Reference task ids: `[P4.2]`.
- Rebase on `main` daily. Never force-push `main`. Never commit `.env`, tokens or emails.
- A PR description includes: the tasks done, design notes, any new scopes and why, test evidence (`npm run check` output), screenshots for UI, and eval numbers for prompt changes.
- Commit trailer: `Co-Authored-By: <your model> <noreply@…>` if your tool adds one.

## 8. Definition of done (per task)
- [ ] Code lives where `docs/STRUCTURE.md` says (and STRUCTURE.md is updated if you added a file)
- [ ] `npm run check` green; new logic has tests
- [ ] `forge lint` clean (if the manifest changed)
- [ ] No secrets or PII in code, logs or fixtures
- [ ] Errors handled per §3; idempotent
- [ ] Docs updated (README status table, PLAN checkbox, CODING_AGENTS/SECURITY if relevant)
- [ ] PR opened with evidence; **not merged by the agent**

## 9. Things agents commonly get wrong here
- Inventing Forge module names, event names, scopes or SDK methods. **Check `docs/FORGE_REFERENCE.md`, then the docs.**
- Calling the LLM inside a trigger or a resolver (timeouts).
- Throwing from a consumer instead of returning `InvocationError`.
- Pushing a plain object to a queue: `@forge/events` v2+ needs `{ body: {...} }`.
- Expecting the Jira event `timestamp` to be ISO: it's epoch milliseconds (Confluence uses ISO `eventCreatedDate`).
- Sending both `temperature` and `top_p` to the LLM. Omit both for Claude 5.x models.
- Adding a scope "just in case": every scope triggers a reinstall/consent and hurts trust.
- Using `asApp()` reads to answer user questions without considering permissions.
- Writing to the demo site in tests. Tests must be fully offline.
- Editing an existing migration instead of adding a new one.

## 10. Demo-first mindset
Judges see a 3-minute video (see `docs/PLAN.md` §5). Every feature must be **visible, fast and correct on the seed data**. Prefer finishing and polishing a step of the demo over starting a new capability. If a feature can't be demoed by the day-4 freeze, raise it with the integrator.
