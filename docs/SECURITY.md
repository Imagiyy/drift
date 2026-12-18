# Drift Security Review

**Scope:** White-box security review of Drift (`manifest.yml`, `src/**`, `package.json`), following `forge-security-review` methodology.

---

## 1. Attack Surface & Execution Map

| Entry point                                                                                                                                           | Mechanism                            | AuthN / AuthZ control                                                                                                                         | Underlying privilege                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `issue-panel-resolver` (`jira:issuePanel`)                                                                                                            | UI Kit bridge `invoke()`             | `asUser()` issue visibility check (`getIssue(..., true)`), issue ownership check on `findingId`, and `asUser()` Confluence quote/link filter  | Reads/updates `findings` only for visible issue                           |
| `byline-resolver` (`confluence:contentBylineItem`)                                                                                                    | UI Kit bridge `invoke()`             | `asUser()` page visibility check (`canViewPageAsUser`)                                                                                        | Reads decisions for that page; queues re-index                            |
| `dashboard-resolver` (`confluence:globalPage`)                                                                                                        | UI Kit bridge `invoke()`             | Fail-closed `asUser()` space+page visibility filter (`filterVisibleDecisionsForUser`); `asUser()` space page listing on onboarding index      | Never exposes decisions from hidden Confluence spaces or restricted pages |
| `settings-resolver` (`jira:adminPage`)                                                                                                                | UI Kit bridge `invoke()`             | `isJiraAdminAsUser()` (`/rest/api/3/mypermissions?permissions=ADMINISTER`) on read, write, and admin index                                    | Admin-only read/write of `settings` and audit log                         |
| Rovo & MCP actions (`find-decisions`, `check-change`, `check-issue`, `context-brief`, `get-context`, `explain-why`, `index-space`, `dismiss-finding`) | `rovo:agent` / `rovo:mcp`            | Strict input validation + fail-closed `asUser()` Jira issue, Bitbucket PR (on `dismiss-finding`), and Confluence space+page visibility checks | User-scoped access across Confluence & Jira                               |
| `decision-bridge` (`bitbucket/` companion `webtrigger`, `response.type: static`)                                                                      | Inbound HTTPS webhook                | Fail-closed HMAC-SHA256 (`timingSafeEqual`) over `timestamp.body`, 300 s window, plus SQL `claimAudit` signature replay guard                 | Upserts synced decision snapshots into Bitbucket workspace SQL only       |
| Product triggers (`page-trigger`, `issue-trigger`, `issue-assign-trigger`, `pr-trigger`) & consumers                                                  | Forge async events (`@forge/events`) | Platform-authenticated event delivery; `ignoreSelf: true` on Jira triggers                                                                    | `asApp()` background indexing, checking, comments                         |
| Scheduled maintenance (`daily-maintenance`)                                                                                                           | `scheduledTrigger` (`day`)           | Platform-invoked headless timer                                                                                                               | Prunes expired `links`, syncs cache/bylines, deduplicated tasks           |

---

## 2. Deterministic Static Analysis & Dependency Scan

### Static analysis (`forge-security-review/scripts/run_static_analysis.sh`)

- **FSRT (`v0.1.1`)**: `completed`, **0 findings**.
- **OpenGrep (`1.16.2`, Forge ruleset)**: `completed`, **15 findings (5 ERROR, 10 WARNING)**, 0 file errors:
  - **5 × `ERROR` (`forge-webtrigger-missing-auth`)**: Flagged `src/handlers/consumers/{brief,checkIssue,checkPullRequest,indexPage,stale}.ts` because they destructure `event.body`. **Dropped after manifest correlation**: none of these 5 functions are declared under `modules.webtrigger` (all 5 are internal `@forge/events` `consumer` queue workers). The sole `webtrigger` module (`decision-bridge` → `src/handlers/webtriggers/decisionBridge.ts`) enforces fail-closed HMAC verification (`verifyHmacSignature`) and returns `outputKey: 'unauthorized'` (HTTP 401) when invalid or unconfigured.
  - **9 × `WARNING` (`forge-module-state-holds-request-data`)**: Flagged module-level stateless `new Queue(...)` pushes in `triggers/*` and `resolvers/*` (no request/tenant data is stored).
  - **1 × `WARNING` (`forge-sandbox-no-filesystem`)**: Flagged `eval/run.ts` (offline CLI developer script, never bundled into the Forge runtime).
  - _Prior scan (`2` module-level cache warnings in `src/atlassian/confluence.ts` and `src/atlassian/users.ts`) were fixed by removing module-scoped user/space caches._

### Dependencies (`npm audit --omit=dev --json`)

- **Critical / Moderate / Low:** 0.
- **High (8 transitive entries from 1 root advisory):** `prosemirror-view < 1.42.3` (GHSA-c8x8-7fp4-3x9w, CWE-79 paste XSS) pulled transitively by `@forge/react` / `@forge/bridge`. Drift runs no ProseMirror rich-text paste editor in Custom UI (`render: native` UI Kit only), and backend Node runtime does not execute client DOM code. Upgrade once Atlassian bumps `@forge/react` / `@forge/bridge` beyond the vulnerable transitive range.

---

## 3. Hardening Implemented in Phase 7

1. **Rovo `index-space` authorization (`src/handlers/actions/indexSpace.ts`)**: Switched from `asApp()` to `listSpacePageIds(spaceKey, 1000, true)` (`asUser()`) so non-authorized users cannot trigger indexing of restricted Confluence spaces.
2. **Fail-closed Confluence space + page visibility (`src/services/visibility.ts`)**: Uses paginated `listVisibleSpaceKeysAsUser()` + `filterAccessiblePageIdsAsUser()` (`asUser()`) and fails closed on API error or unavailability across `findDecisions`, `getContext`, `checkChange`, `checkIssue`, `contextBrief`, `whyChain`, `issuePanel`, and `dashboard`.
3. **Zero settings cache & per-installation schema isolation (`src/services/settings.ts`, `src/db/schema.ts`, `src/atlassian/confluence.ts`, `src/atlassian/users.ts`)**: Removed all module-level settings/user/space caches and keyed migration readiness strictly by `getAppContext().installationAri.installationId` (never globally across sites).
4. **PR rule tampering, dismissal authz, and bridge hardening (`src/services/pullRequests.ts`, `src/handlers/actions/dismissFinding.ts`, `src/handlers/webtriggers/decisionBridge.ts`)**: Removed `decision-bridge` from site `manifest.yml`, added SQL signature replay protection on `decision-bridge`, restricted ADR reads strictly to `pr.destinationBranch`, and enforced fail-closed authz on non-Jira `dismiss-finding` targets.

---

## 4. Key Controls Summary

- **SQL injection:** 100% parameterised `sql.prepare(...).bindParams(...)` queries across `src/db/repo/*`; dynamic `LIMIT` values are parsed, integer-truncated, and strictly range-clamped before interpolation.
- **Prompt injection:** All Confluence storage HTML, Jira issue fields, and Bitbucket PR diffs/titles are placed inside `<untrusted_page>` / `<untrusted_change>` tags in user messages (never system prompts). Every LLM output is extracted with `extractJson`, schema-validated with Zod (`src/llm/schemas.ts`), checked against verbatim source text (`quoteAppearsIn`) or real decision IDs, and rejected cleanly if invalid.
- **No data egress / Runs on Atlassian:** Zero `permissions.external` entries and zero `remotes`. All AI inference uses `@forge/llm` (Atlassian-hosted Claude). Inbound `decision-bridge` webtrigger uses `response.type: static` so `manifest.yml` remains eligible for **Runs on Atlassian**.
- **Minimal scopes:**
  - Core Jira + Confluence scopes: `read:confluence-content.summary`, `read:page:confluence`, `write:page:confluence` (byline content properties), `read:space:confluence`, `read:jira-work`, `write:jira-work`.
  - Teamwork Graph scopes: `read:graph:user:atlassian`, `read:graph:team:atlassian`, `read:graph:page:confluence`, `read:graph:issue:jira`.
  - Bitbucket workspace scopes are isolated in companion `bitbucket/manifest.template.yml` (`MANIFEST_INVALID_RULE` prevents mixing workspace and site scopes in one manifest).
- **Secrets & PII hygiene:** Zero secrets, API keys, emails, page bodies, or diffs are written to source files or structured logs (logs record IDs, counts, latencies, and status codes only).

---

## 5. Coverage & Runtime Verification Gaps (Needs Runtime Check)

- **Spike S4 (`avi:jira:assigned:issue`):** Live payload and Rovo Studio "Work items" surface assignability remain unverified on the live demo site (`docs/PLAN.md` task 3.4).
- **Bitbucket companion deploy (`bitbucket/`):** Isolated companion manifest (`bitbucket/manifest.template.yml`) — including PR checks, merge check, and merged-PR staleness (`stale-consumer`) — has only been verified with offline mocks so far and must be registered and installed against a real Bitbucket workspace (`one-atlas-jgya`) to test live once Phase 0.4 link/token setup completes.
- **`DRIFT_BRIDGE_SECRET` configuration:** Before enabling the `decision-bridge` webtrigger in staging/production, set the HMAC shared secret via `forge variables set --encrypt DRIFT_BRIDGE_SECRET <random-32B-secret>`. Without it, the webtrigger fails closed with HTTP `401`.
- **NPM audit transitive advisory:** Track upstream `@forge/react` updates resolving `prosemirror-view` (`GHSA-c8x8-7fp4-3x9w`).
