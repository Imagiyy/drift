# Drift Security Review

**Scope:** White-box security review of Drift (`manifest.yml`, `src/**`, `package.json`), following `forge-security-review` methodology.

---

## 1. Attack Surface & Execution Map

| Entry point                                                                                                                                           | Mechanism                            | AuthN / AuthZ control                                                                                                                         | Underlying privilege                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `issue-panel-resolver` (`jira:issuePanel`)                                                                                                            | UI Kit bridge `invoke()`             | `asUser()` issue visibility check (`getIssue(..., true)`), issue ownership check on `findingId`, and `asUser()` Confluence decision filter (omits restricted-page findings) | Reads/updates `findings` only for visible issue & visible decisions |
| `byline-resolver` (`confluence:contentBylineItem`)                                                                                                    | UI Kit bridge `invoke()`             | `asUser()` page visibility check (`canViewPageAsUser`)                                                                                                                          | Reads decisions for that page; queues re-index                      |
| `dashboard-resolver` (`confluence:globalPage`)                                                                                                        | UI Kit bridge `invoke()`             | Fail-closed `asUser()` space+page visibility filter across decisions, pages, and KPI metrics; `asUser()` space page listing on onboarding index                                 | Never exposes hidden spaces, decisions, or metric counts            |
| `settings-resolver` (`jira:adminPage`)                                                                                                                | UI Kit bridge `invoke()`             | `isJiraAdminAsUser()` (`/rest/api/3/mypermissions?permissions=ADMINISTER`) on read, write, and admin index                                                                      | Admin-only read/write of `settings` and audit log                   |
| Rovo & MCP actions (`find-decisions`, `check-change`, `check-issue`, `context-brief`, `get-context`, `explain-why`, `drift-status`, `index-space`, `dismiss-finding`) | `rovo:agent` / `rovo:mcp` | Strict input validation + fail-closed `asUser()` checks across Confluence spaces/pages, Jira issues (401/403/404 masked as not-visible), and Jira admin `watchedSpaces` visibility | User-scoped access across Confluence & Jira in the main app; PR findings live in the isolated Bitbucket companion app |
| `decision-bridge` (`bitbucket/` companion `webtrigger`, `response.type: static`)                                                                      | Inbound HTTPS webhook                | Fail-closed 512 KB body cap + HMAC-SHA256 (`timingSafeEqual`) over `timestamp.body`, 300 s window, plus SQL `claimAudit` replay guard (pruned after 24 h)                       | Upserts bounded snapshot payloads into Bitbucket workspace SQL only |
| Product triggers (`page-trigger`, `issue-trigger`, `issue-assign-trigger`, `pr-trigger`) & consumers                                                  | Forge async events (`@forge/events`) | Platform-authenticated event delivery; `ignoreSelf: true` on Jira triggers                                                                                                      | `asApp()` background indexing, checking, comments                   |
| Scheduled maintenance (`daily-maintenance`)                                                                                                           | `scheduledTrigger` (`day`)           | Platform-invoked headless timer                                                                                                                                                 | Prunes expired links/bridge audits, purges deleted Confluence pages, syncs cache/bylines, creates deduplicated stale tasks |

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
- **High (resolved):** `prosemirror-view < 1.42.3` (GHSA-c8x8-7fp4-3x9w, CWE-79 paste XSS) pulled transitively by `@forge/react` / `@forge/bridge` is now pinned to `1.44.4` via `overrides` in `package.json`; `npm audit --omit=dev` reports 0 vulnerabilities.

### Resolved advisory details
- Drift runs no ProseMirror rich-text paste editor in Custom UI (`render: native` UI Kit only), and backend Node runtime does not execute client DOM code. Upgrade once Atlassian bumps `@forge/react` / `@forge/bridge` beyond the vulnerable transitive range.

---

## 3. Hardening & Remediation Summary

1. **Rovo & MCP fail-closed scoping (`src/handlers/actions/*`, `src/handlers/resolvers/*`, `src/services/whyChain.ts`)**:
   - `indexSpace` uses `asUser()` (`listSpacePageIds(..., true)`) and respects configured `watchedSpaces` allowlists.
   - `findDecisions`, `getContext`, `checkChange`, `checkIssue`, `checkIssueAction` (`previouslyReported`), `contextBrief`, `whyChain`, `issuePanel`, `driftStatus`, and `dashboard` all enforce fail-closed `asUser()` checks across Confluence spaces+pages, Jira issues (returning `undefined` on 401/403/404 to eliminate existence oracles), and nested finding `jiraKeys`. Bitbucket PR targets fail closed in the main app (no Bitbucket scopes); PR data is isolated in the companion app. Non-admins never see restricted `watchedSpaces` keys in `driftStatus` or `dashboard`.
2. **Zero cross-tenant warm-container state (`src/services/settings.ts`, `src/db/schema.ts`, `src/atlassian/{confluence,users}.ts`)**: Removed all module-level settings/user/space caches and keyed migration readiness strictly by `getAppContext().installationAri.installationId`, probing `SELECT name FROM __migrations` via `sql.prepare` before invoking DDL `migrationRunner.run()`.
3. **Prompt-injection & input hardening (`src/lib/text.ts`, `src/llm/prompts/*`, `src/handlers/webtriggers/decisionBridge.ts`, `src/services/bridge.ts`)**: Neutralized XML prompt-boundary tags inside untrusted page, issue, PR diff, and decision strings (`sanitizePromptText`); capped `decision-bridge` payloads at 512 KB prior to HMAC/JSON parsing; validated Bitbucket `decision-bridge` `http(s)` URLs and decision/tag array bounds; and rejected invalid `resolution` strings in `dismissFinding`.
4. **PR rule tampering & Confluence lifecycle hygiene (`src/services/pullRequests.ts`, `src/handlers/triggers/confluence.ts`, `src/handlers/scheduled/maintenance.ts`)**: Restricted in-repo ADR reads strictly to `pr.destinationBranch`, subscribed to Confluence `archived`/`restored`/`unarchived`/`moved` events within minimal scopes, and purged deleted/trashed Confluence pages during `dailyMaintenance`.

---

## 4. Key Controls Summary

- **SQL injection:** 100% parameterised `sql.prepare(...).bindParams(...)` queries across `src/db/repo/*`; dynamic `LIMIT` values are parsed, integer-truncated, and strictly range-clamped before interpolation.
- **Prompt injection:** All Confluence storage HTML, Jira issue fields, and Bitbucket PR diffs/titles are XML-tag sanitized (`sanitizePromptText`) and placed inside fenced tags in user messages (never system prompts). Every LLM output is extracted with `extractJson`, schema-validated with Zod (`src/llm/schemas.ts`), checked against verbatim source text (`quoteAppearsIn`) or real decision IDs, and rejected cleanly if invalid.
- **No data egress / Runs on Atlassian:** Zero `permissions.external` entries and zero `remotes`. All AI inference uses `@forge/llm` (Atlassian-hosted Claude). Inbound `decision-bridge` webtrigger uses `response.type: static` so `manifest.yml` remains eligible for **Runs on Atlassian**.
- **Minimal scopes:**
  - Core Jira + Confluence scopes: `read:confluence-content.summary`, `read:page:confluence`, `write:page:confluence` (byline content properties), `read:space:confluence`, `read:jira-work`, `write:jira-work`, `read:jira-user` (owner display names via `/rest/api/3/user`).
  - Teamwork Graph scopes: `read:graph:user:atlassian`, `read:graph:team:atlassian` (via curated `atlassianUserInTeams` query).
  - Bitbucket workspace scopes are isolated in companion `bitbucket/manifest.template.yml` (`MANIFEST_INVALID_RULE` prevents mixing workspace and site scopes in one manifest).
- **Secrets & PII hygiene:** Zero secrets, API keys, emails, page bodies, or diffs are written to source files or structured logs (logs record IDs, counts, latencies, and status codes only).

---

## 5. Coverage & Runtime Verification Gaps (Needs Runtime Check)

- **Spike S4 (`avi:jira:assigned:issue`):** Live payload and Rovo Studio "Work items" surface assignability remain unverified on the live demo site (`docs/PLAN.md` task 3.4).
- **Bitbucket companion deploy (`bitbucket/`):** Isolated companion manifest (`bitbucket/manifest.template.yml`) — including PR checks, merge check, and merged-PR staleness (`stale-consumer`) — has only been verified with offline mocks so far and must be registered and installed against a real Bitbucket workspace (`<workspace>`) to test live once Phase 0.4 link/token setup completes.
- **`DRIFT_BRIDGE_SECRET` configuration:** Before enabling the `decision-bridge` webtrigger in staging/production, set the HMAC shared secret via `forge variables set --encrypt DRIFT_BRIDGE_SECRET <random-32B-secret>`. Without it, the webtrigger fails closed with HTTP `401`.
- **NPM audit transitive advisory:** Mitigated via `overrides` pinning `prosemirror-view` to `1.44.4` (`npm audit --omit=dev` reports 0 vulnerabilities); remove the override once upstream `@forge/react` bumps past `GHSA-c8x8-7fp4-3x9w`.
