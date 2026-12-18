# Drift: target repository structure

This is the **map every AI agent builds against**. It lists every file the finished app needs, what it is for, and which phase and lane (see [`PLAN.md`](PLAN.md)) owns it.

**Legend**
- ✅ exists now
- 🔁 exists, but gets moved or split in **Phase 2.0 (refactor, integrator only, before the lanes start)**
- 🆕 to create
- `[P3·B]` = Phase 3, Lane B. Lanes: **A** engine · **B** Jira/agent · **C** Bitbucket/MCP · **D** graph/stale · **E** UI · **F** quality · **I** integrator (you)

**Rules for agents**
1. Create files only where this map puts them. If you need a file that isn't listed, add it in the folder whose purpose fits, **and add a line for it here in the same PR**.
2. Files marked **(contract)** are shared between lanes. Change them only in a separate, small PR that is merged first.
3. Every `src/**` module that has logic gets a matching test in `test/**` with the same relative path.
4. Forge function entry points are exported **only** from `src/index.ts`; `manifest.yml` handlers point at `index.<exportName>`.
5. Never put secrets, emails or API tokens in any file. Use environment variables or `forge variables set`.

---

## Full tree

```
drift/
├── .github/
│   ├── workflows/
│   │   ├── ci.yml                         ✅      typecheck + lint + tests on every push/PR           [F]
│   │   └── eval.yml                       ✅      manual: runs eval harness, uploads report artifact   [P2·A]
│   ├── pull_request_template.md           ✅      summary, phase/task ids, test evidence, screenshots  [I]
│   └── ISSUE_TEMPLATE/
│       ├── bug.md                         ✅                                                           [I]
│       └── task.md                        ✅      one PLAN.md task per issue                           [I]
│
├── .husky/
│   └── pre-commit                         ✅      format + typecheck + lint + test + manifest lint  [P7·F]
│
├── CLAUDE.md                              ✅      agent rules for Claude Code: points at AGENTS.md     [I]
├── AGENTS.md                              ✅      agent rules for any tool (Gemini, Cursor): commands,
│                                                  conventions, contracts, "read PLAN + STRUCTURE first" [I]
├── README.md                              ✅                                                           [I]
├── CHANGELOG.md                           ✅      Keep a Changelog format                              [P8·I]
├── CONTRIBUTING.md                        ✅      branch/worktree flow, PR rules, how to deploy        [I]
├── LICENSE                                ✅      MIT                                                  [I]
├── manifest.yml                           ✅ (contract) all Forge modules, scopes, app id             [I]
├── package.json                           ✅      scripts: check, test, lint, eval, seed, deploy       [I]
├── package-lock.json                      ✅
├── tsconfig.json                          ✅
├── vitest.config.ts                       ✅      coverage thresholds, test/ setup file                [P2.0·I]
├── eslint.config.js                       ✅      typescript-eslint rules                              [P2.0·I]
├── .prettierrc                            ✅
├── .editorconfig                          ✅
├── .nvmrc                                 ✅      22.23.4 (or newer)
├── .env.example                           ✅      ATLASSIAN_SITE / EMAIL / API_TOKEN placeholders for scripts
├── .gitignore                             ✅
│
├── prompts/                                       Rovo agent instructions (loaded via manifest `resources`)
│   └── agent.md                           ✅      Drift Rovo agent prompt (v2 in P3)                   [P3·B]
│
├── static/                                        Static assets referenced from the manifest
│   └── icons/
│       ├── drift.svg                      ✅      app icon                                             [P3·B/P6·E]
│       └── drift-agent.svg                ✅      Rovo agent icon                                      [P3·B/P6·E]
│
├── src/
│   ├── index.ts                           ✅ (contract) ONLY place Forge handlers are exported         [I]
│   ├── config.ts                          ✅ (contract) defaults: models, thresholds, queue names      [I]
│   │
│   ├── types/                             ✅ (contract) shared domain types, no runtime code           [P2.0·I]
│   │   ├── decision.ts                            Decision, DecisionStatus, DecisionSource
│   │   ├── finding.ts                             Finding, Verdict, TargetType (jira | bitbucket-pr | change)
│   │   ├── change.ts                              ChangeKind, ChangeInput (text | diff | plan) + metadata
│   │   ├── settings.ts                            Settings shape + defaults
│   │   ├── graph.ts                               Owner, Team, EntityRef, Link
│   │   └── events.ts                              typed product event payloads (Confluence/Jira/Bitbucket)
│   │
│   ├── lib/                                       Pure helpers: no Forge imports, 100% unit-tested
│   │   ├── text.ts                        ✅      storage/ADF → text, quote check, hash, truncate
│   │   ├── json.ts                        ✅      robust JSON extraction from LLM output
│   │   ├── rank.ts                        ✅      BM25 ranking
│   │   ├── adf.ts                         ✅      Jira comment ADF builders (+ brief, stale-task ADF)  [P3·B]
│   │   ├── log.ts                         ✅      structured logging
│   │   ├── markdown.ts                    ✅      Bitbucket PR comment Markdown builders               [P4·C]
│   │   ├── diff.ts                        ✅      unified-diff parser + reducer (drop lockfiles/generated) [P4·C]
│   │   ├── chunk.ts                       ✅      split long pages by heading for extraction           [P2·A]
│   │   ├── keys.ts                        ✅      Jira key parsing from PR titles/branches/commits      [P4·C]
│   │   ├── hmac.ts                        ✅      sign/verify web-trigger requests (static bridge)      [P4·C]
│   │   └── time.ts                        ✅      MySQL datetime helpers, TTL checks                    [P2·A]
│   │
│   ├── llm/
│   │   ├── client.ts                      ✅      Forge LLM chat → JSON, usage logging
│   │   ├── schemas.ts                     ✅ (contract) zod schemas for every LLM output
│   │   └── prompts/                       ✅      split from prompts.ts                                [P2.0·I]
│   │       ├── index.ts                           re-exports
│   │       ├── extract.ts                         decision extraction                                 [P2·A]
│   │       ├── check.ts                           change vs decisions                                 [P2·A]
│   │       ├── supersede.ts               ✅      does decision X replace decision Y?                  [P2·A]
│   │       ├── brief.ts                   ✅      assignable-agent context brief                       [P3·B]
│   │       └── stale.ts                   ✅      does merged change make a decision outdated?         [P5·D]
│   │
│   ├── db/
│   │   ├── schema.ts                      ✅ (contract) append-only migrations v001…                  [I]
│   │   └── repo/                          ✅      split from repo.ts                                   [P2.0·I]
│   │       ├── index.ts                           re-exports
│   │       ├── pages.ts                           pages table
│   │       ├── decisions.ts                       decisions table (+ status, supersession)            [P2·A]
│   │       ├── findings.ts                        findings table (+ bitbucket-pr, context JSON)
│   │       ├── settings.ts                ✅      settings table (v004)                                [P2·A]
│   │       ├── audit.ts                   ✅      audit table (v005)                                   [P2·A]
│   │       └── links.ts                   ✅      relationship cache (v006)                            [P5·D]
│   │
│   ├── atlassian/                                 Thin REST/GraphQL wrappers: no business logic
│   │   ├── confluence.ts                  ✅      pages, spaces (+ byline property & asUser check)
│   │   ├── jira.ts                        ✅      issues, comments (+ create task, remote links)       [P3·B / P5·D]
│   │   ├── bitbucket.ts                   ✅      PR, diff, comments, repo ADR reads                   [P4·C]
│   │   ├── teamworkGraph.ts               ✅      owner/team/relationship queries (from spike S5)      [P5·D]
│   │   └── users.ts                       ✅      account id → display name (cached)                   [P5·D]
│   │
│   ├── services/                                  Business logic. Import from atlassian/, db/, llm/, lib/
│   │   ├── indexer.ts                     ✅      page → decisions (+ chunking, supersession)          [P2·A]
│   │   ├── checker.ts                     ✅ (contract) checkChange(kind, text) → CheckOutcome
│   │   ├── issues.ts                      ✅      Jira check flow + comment                            [P3·B]
│   │   ├── pullRequests.ts                ✅      PR check flow + comment + mergeCheck                 [P4·C]
│   │   ├── brief.ts                       ✅      assignable-agent context brief                       [P3·B]
│   │   ├── supersession.ts                ✅      mark older decisions superseded                      [P2·A]
│   │   ├── staleness.ts                   ✅      possibly-stale detection + owner task               [P5·D]
│   │   ├── ownership.ts                   ✅      decision/page → owner + team (TWG, REST fallback)    [P5·D]
│   │   ├── whyChain.ts                    ✅      issue/PR/path → pages → decisions                    [P5·D]
│   │   ├── settings.ts                    ✅      getSettings() direct SQL read (no cross-site cache)   [P2·A]
│   │   ├── visibility.ts                  ✅      fail-closed Confluence space + page visibility checks [P7·F]
│   │   └── bridge.ts                      ✅      cross-install decision access (Option D + webtrigger) [P4·C]
│   │
│   ├── handlers/                          ✅      split from events.ts / actions.ts                    [P2.0·I]
│   │   ├── triggers/                              Thin: validate event → enqueue. Never call the LLM here.
│   │   │   ├── lifecycle.ts                       installed/upgraded → migrations
│   │   │   ├── confluence.ts                      page created/updated/archived/restored/unarchived/moved
│   │   │   ├── jira.ts                            issue created/updated/assigned/transitioned          [P3·B]
│   │   │   └── bitbucket.ts               ✅      PR created/updated/fulfilled + mergeCheck            [P4·C]
│   │   ├── consumers/                             Queue workers (≤ 900 s). Return InvocationError to retry.
│   │   │   ├── retry.ts                           InvocationError retry classifier
│   │   │   ├── migrations.ts
│   │   │   ├── indexPage.ts
│   │   │   ├── checkIssue.ts
│   │   │   ├── checkPullRequest.ts        ✅                                                           [P4·C]
│   │   │   ├── brief.ts                   ✅                                                           [P3·B]
│   │   │   └── stale.ts                   ✅                                                           [P5·D]
│   │   ├── actions/                               Rovo actions = MCP tools. Return JSON, never throw.
│   │   │   ├── shared.ts                          safely() error wrapper and input helpers
│   │   │   ├── findDecisions.ts
│   │   │   ├── checkChange.ts
│   │   │   ├── checkIssue.ts
│   │   │   ├── indexSpace.ts
│   │   │   ├── dismissFinding.ts
│   │   │   ├── status.ts
│   │   │   ├── getContext.ts              ✅      decisions + findings for a topic/path/issue (MCP)    [P4·C]
│   │   │   ├── explainWhy.ts              ✅      why-chain for an issue/PR                            [P5·D]
│   │   │   └── contextBrief.ts            ✅      brief on demand (assignable agent)                   [P3·B]
│   │   ├── resolvers/                     ✅      @forge/resolver backends for UI Kit frontends
│   │   │   ├── issuePanel.ts                      list/dismiss/resolve/recheck                         [P3·B]
│   │   │   ├── byline.ts                          page decisions + health                              [P5·D]
│   │   │   ├── dashboard.ts               ✅      registry table + KPIs + space picker                 [P6·E]
│   │   │   └── settings.ts                ✅      read/write settings (admin only)                     [P6·E]
│   │   ├── webtriggers/                   ✅
│   │   │   └── decisionBridge.ts                  HMAC-verified static bridge sync for Bitbucket        [P4·C]
│   │   └── scheduled/                     ✅
│   │       └── maintenance.ts                     daily: refresh link cache, re-check stale, prune      [P5·D]
│   │
│   └── frontend/                          ✅      UI Kit (React, `render: native`)
│       ├── shared/
│       │   ├── components/
│       │   │   ├── FindingCard.tsx                verdict, decision, quote, link, actions             [P3·B]
│       │   │   ├── DecisionCard.tsx       ✅                                                           [P5·D]
│       │   │   ├── ConfidenceBadge.tsx                                                                 [P3·B]
│       │   │   ├── StatusLozenge.tsx      ✅      active / possibly stale / superseded                [P5·D]
│       │   │   └── EmptyState.tsx         ✅      onboarding empty-state wrapper                     [P6·E]
│       │   └── hooks/
│       │       └── useResolver.ts                 invoke() wrapper with loading/error state            [P3·B]
│       ├── issue-panel/
│       │   └── index.tsx                          Jira issue panel                                     [P3·B]
│       ├── byline/
│       │   └── index.tsx                  ✅      Confluence byline popup                              [P5·D]
│       ├── dashboard/
│       │   ├── index.tsx                  ✅      decision registry page + onboarding                  [P6·E]
│       │   ├── KpiTiles.tsx               ✅
│       │   └── DecisionTable.tsx          ✅
│       └── settings/
│           └── index.tsx                  ✅      admin settings page                                  [P6·E]
│
├── test/                                          Mirrors src/. Vitest. No Forge runtime needed.
│   ├── setup.ts                           ✅      global vi.mock for @forge/* modules                  [P2.0·I]
│   ├── helpers/
│   │   ├── forgeMocks.ts                  ✅      fake sql/llm/api/queue with in-memory state          [P2.0·I]
│   │   └── factories.ts                   ✅      makeDecision(), makeFinding(), makeEvent()
│   ├── fixtures/
│   │   ├── pages/*.html                   🆕      Confluence storage samples (macros, tables, long)
│   │   ├── adf/*.json                     🆕      Jira descriptions
│   │   ├── diffs/*.diff                   🆕      PR diffs incl. lockfile/generated noise              [P4·C]
│   │   ├── events/*.json                  🆕      real trigger payloads captured with forge logs
│   │   └── llm/*.json                     🆕      recorded model outputs (good, malformed, injected)
│   ├── unit/
│   │   ├── db/         decisions
│   │   ├── lib/        text · json · rank · adf · time · markdown · diff · chunk · keys · hmac
│   │   ├── services/   indexer · checker · issues · pullRequests · bridge · brief · ownership · staleness · whyChain · settings · supersession
│   │   └── handlers/   triggers · consumers · actions (input validation, error shapes)
│   └── integration/
│       ├── indexAndCheck.test.ts          ✅      page -> decisions -> issue -> stale + 200/100 load [P7·F]
│       └── prFlow.test.ts                 ✅      PR trigger -> consumer -> comment + mergeCheck     [P7·F]
│
├── eval/                                  ✅      Quality measurement (precision/recall)              [P2·A]
│   ├── README.md                                  how to run, how to add cases
│   ├── golden/
│   │   ├── pages.json                             15 pages + expected decisions
│   │   ├── issues.json                            25 issues + expected verdicts (≈40% controls)
│   │   └── diffs/                                 PR diffs + expected verdicts
│   ├── run.ts                                     calls the deployed actions via forge tunnel / web trigger
│   └── reports/                                   generated, git-ignored except latest.md
│
├── scripts/
│   ├── seed/                              ✅      from seed.mjs / seed-data.mjs                        [P2.0·I]
│   │   ├── index.mjs                              CLI: pages | issues | bitbucket | reset | all
│   │   ├── atlassian.mjs                          shared REST client (Basic auth from env)
│   │   ├── data/
│   │   │   ├── pages.mjs                          Lumen Pay Confluence pages
│   │   │   ├── issues.mjs                         Jira issues with `expect` labels
│   │   │   └── pullRequests.mjs           ✅      branch → patch → expected verdict                   [P4·C]
│   │   ├── bitbucket.mjs                  ✅      create repo, push demo-repo/, open PRs              [P4·C]
│   │   └── reset.mjs                      ✅      delete seeded content and reseed                     [P8·I]
│   └── release.mjs                        ✅      bump version, check, print release tag steps         [P8·I]

├── bitbucket/                             ✅      Companion Bitbucket Forge app (S2 isolation)       [P4·C]
│   ├── README.md                                  register, deploy & install instructions
│   ├── manifest.template.yml                      Bitbucket triggers, mergeCheck, static webtrigger, scopes
│   └── src/index.ts                               re-exports PR & bridge handlers from ../../src

├── demo-repo/                             ✅      Source for the Bitbucket "lumen-payments" repo        [P4·C]
│   ├── README.md
│   ├── docs/decisions/                            in-repo ADRs (option D fallback)
│   │   └── 0001-*.md …
│   ├── services/billing/…                         small realistic TS service code
│   ├── services/ledger/…
│   └── patches/                                   one patch per demo PR
│       ├── 01-billing-calls-ledger-directly.patch     (conflict: ADR-004)
│       ├── 02-add-mongodb-onboarding.patch            (conflict: ADR-001)
│       └── 03-jsonb-country-fields.patch              (clean control)
│
├── marketplace/                           ✅      Listing assets                                       [P8·I]
│   ├── listing.md                                 name, tagline, summary, highlights, description
│   ├── privacy-policy.md                          published via GitHub Pages
│   ├── security-self-assessment.md
│   └── screenshots/                               1–5 PNGs, 1840×900 (checklist in README.md)
│
└── docs/
    ├── PLAN.md                            ✅      phases, lanes, schedule
    ├── STRUCTURE.md                       ✅      this file
    ├── FORGE_REFERENCE.md                 ✅      verified Forge API facts: agents use this, not memory
    ├── LANE_PROMPTS.md                    ✅      copy-paste kick-off prompt per lane
    ├── DEVPOST.md                         ✅      submission write-up draft                            [P8·I]
    ├── ARCHITECTURE.md                    ✅      diagrams, data flow, §2.1 decision                   [P8·I]
    ├── DEMO.md                            ✅      demo script + reset checklist                         [P8·I]
    ├── CODING_AGENTS.md                   ✅      MCP setup + CLAUDE.md/Cursor rules snippet           [P4·C]
    ├── SECURITY.md                        ✅      threat model + review results + FSRT/OpenGrep      [P7·F]
    ├── COST.md                            ✅      measured LLM/invocation costs + controls           [P7·F]
    ├── EVAL.md                            ✅      latest eval results + methodology                    [P2·A]
    ├── adr/                               ✅      Drift's OWN decisions (Drift can index itself!)
    │   ├── 0001-forge-llm-over-external-api.md
    │   ├── 0002-bm25-not-vectors.md
    │   ├── 0003-verbatim-quote-grounding.md
    │   └── 0004-cross-install-bridge.md
    ├── spikes/                            ✅      S1, S2, S5, S8, S9 recorded; S3, S4, S6, S7 pending [P1·I]
    └── images/
        ├── architecture.png               🆕
        └── demo/*.gif                     🆕
```

---

## Manifest modules the finished app needs

| Module | Key | Handler / resource | Phase |
|---|---|---|---|
| `llm` | `drift-llm` | | ✅ |
| `sql` | `drift-db` | | ✅ |
| `trigger` | `lifecycle-trigger`, `page-trigger`, `issue-trigger` | `handlers/triggers/*` | ✅ |
| `trigger` | `issue-assign-trigger` (`avi:jira:assigned:issue`), transition events | `triggers/jira.ts` | P3 |
| `trigger` | `pr-trigger` (`avi:bitbucket:created/updated/fulfilled:pullrequest`) | `triggers/bitbucket.ts` | P4 |
| `consumer` | `drift-migrations`, `drift-index`, `drift-check` | `handlers/consumers/*` | ✅ |
| `consumer` | `drift-pr`, `drift-brief`, `drift-stale` | `handlers/consumers/*` | P3–P5 |
| `rovo:agent` | `drift-agent` (+ assignable config from S4) | `prompts/agent.md` | ✅ / P3 |
| `action` | 6 existing + `get-context`, `explain-why`, `context-brief` | `handlers/actions/*` | ✅ / P3–P5 |
| `rovo:mcp` | `drift-mcp` (read-only tools only) | | ✅ / P4 |
| `jira:issuePanel` | `drift-issue-panel` | `frontend/issue-panel` + `resolvers/issuePanel` | P3 |
| `confluence:contentBylineItem` | `drift-byline` | `frontend/byline` + `resolvers/byline` | P5 |
| `confluence:globalPage` (or `jira:adminPage`) | `drift-dashboard` | `frontend/dashboard` + `resolvers/dashboard` | P6 |
| `jira:adminPage` / `confluence:globalSettings` | `drift-settings` | `frontend/settings` + `resolvers/settings` | P6 |
| `bitbucket:mergeCheck` (or Code Insights report) | `drift-merge-check` | `services/pullRequests.ts` | P4 |
| `webtrigger` | `decision-bridge` | `bitbucket/manifest.template.yml` -> `decisionBridge.ts` | P4 (`bitbucket/` only) |
| `scheduledTrigger` | `daily-maintenance` | `handlers/scheduled/maintenance.ts` | P5 |

Scopes are added only by the PR that introduces the module needing them, with a one-line reason in the PR description.

## Database migrations (append-only, in `src/db/schema.ts`)

| Migration | Change | Phase |
|---|---|---|
| v001–v003 | pages, decisions, findings | ✅ |
| v004 | `settings` table | ✅ P2·A |
| v005 | `audit` table | ✅ P2·A |
| v006 | `links` table | ✅ P5·D |
| v007 | decisions: `status`, `stale_reason`, `stale_since`, `source_kind`, `superseded_by` | ✅ P2·A |
| v008 | `issue_checks` table (issue text hash skip for idempotency) | ✅ P2·A |
| v009 | findings: `context` JSON, index on `(target_type, status)` | ✅ P4·C |
| v010 | pages: `team_id`, `owner_team_name` | ✅ P5·D |
| v011 | settings: `stale_task_project_key` (admin-configurable Jira project for stale tasks) | ✅ P7·F |
| v012 | `issue_checks`: `considered_count`, `total_decisions` coverage telemetry | ✅ P7·F |

Pick the next free number when you add a migration, and never edit one that is already merged.

## Phase 2.0: the refactor before the lanes start (integrator, about 1 hour)

Do this alone, before any lane begins, so the lanes don't conflict on file moves:

1. `src/llm/prompts.ts` → `src/llm/prompts/{index,extract,check}.ts`
2. `src/db/repo.ts` → `src/db/repo/{index,pages,decisions,findings}.ts`
3. `src/handlers/events.ts` → `handlers/triggers/*` + `handlers/consumers/*`
4. `src/handlers/actions.ts` → `handlers/actions/*`
5. Create `src/types/*`, `test/setup.ts`, `test/helpers/*`, and move the tests to `test/unit/**`
6. `scripts/seed*.mjs` → `scripts/seed/**`
7. Add `.nvmrc`, `vitest.config.ts`, `eslint.config.js`
8. `npm run check` is green → commit "Phase 2.0 restructure" → push → **then** start the lanes
