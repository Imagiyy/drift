# Drift Architecture

Drift runs **100% inside Atlassian Forge** (`nodejs22.x`), storing data in Forge SQL and invoking Atlassian-hosted Claude models via `@forge/llm` with zero external egress (**Runs on Atlassian**).

## System Overview

```text
                       ┌──────────────────── Forge Site App ("Drift") ────────────────────┐
  Confluence Events ──▶│ triggers/confluence ─▶ [drift-index] ─▶ indexer ─▶ Claude Haiku  │
  Jira Issue Events ──▶│ triggers/jira       ─▶ [drift-check] ─▶ checker ─▶ Claude Sonnet │
  Jira Assigned     ──▶│ triggers/jira       ─▶ [drift-brief] ─▶ brief   ─▶ Haiku+Sonnet  │
  Jira Done Event   ──▶│ triggers/jira       ─▶ [drift-stale] ─▶ staleness + owner Task   │
  Daily Schedule    ──▶│ scheduledTrigger    ─▶ maintenance (prune cache, sync bylines)   │
                       │                                                                  │
                       │ Forge SQL (MySQL): pages · decisions · findings · settings ·     │
                       │                    audit · links · issue_checks                  │
                       │                                                                  │
  Rovo Chat / Agent ──▶│ rovo:agent ("Drift") ─▶ 9 actions (read/trigger/update)          │
  Claude/Cursor MCP ──▶│ rovo:mcp ("drift-mcp") ─▶ 7 read-only tools (GET)                │
  UI Kit Surfaces   ──▶│ issuePanel · byline · globalPage dashboard · adminPage settings  │
                       └──────────────────────────────────────────────────────────────────┘

                       ┌────────────── Companion Bitbucket App (bitbucket/) ──────────────┐
  Bitbucket PR      ──▶│ triggers/bitbucket   ─▶ [drift-pr]    ─▶ PR comment + mergeCheck │
  PR Merged         ──▶│ triggers/bitbucket   ─▶ [drift-stale] ─▶ SQL stale + PR comment  │
  Merge Attempt     ──▶│ bitbucket:mergeCheck ─▶ fast Forge SQL conflict gate (no LLM)    │
  HMAC Sync Bridge  ◀──│ webtrigger (static)  ─▶ "decision-bridge" (workspace Forge SQL)  │
                       └──────────────────────────────────────────────────────────────────┘
```

## Layering Rules (`AGENTS.md`)

Strict one-way dependencies keep business logic testable completely offline:
`handlers/ (triggers | consumers | actions | resolvers | webtriggers | scheduled)` → `services/` → `(atlassian | db/repo | llm | lib)`

- **`src/lib/`**: Pure deterministic modules with zero `@forge/*` dependencies (HTML/ADF conversion, chunking, BM25 ranking, diff noise reducer, Jira key extraction, HMAC verification, ADF/Markdown builders, time/JSON helpers).
- **`src/atlassian/`**: Thin product REST & Teamwork Graph wrappers (`confluence.ts`, `jira.ts`, `bitbucket.ts`, `teamworkGraph.ts`, `users.ts`).
- **`src/db/`**: Append-only MySQL migrations (`v001`–`v012` in `src/db/schema.ts`, probed via standard `SELECT` on `SELECT name FROM __migrations` before invoking DDL `migrationRunner.run()`) and parameterised repositories (`src/db/repo/*`).
- **`src/llm/`**: `@forge/llm` wrapper (`client.ts`), XML-fenced prompt builders (`prompts/*`), and Zod output schemas (`schemas.ts`).

## Cross-Product Data Decision (§2.1 / Spike S2)

Per [Spike S2](spikes/S2.md), Atlassian Forge forbids mixing Bitbucket workspace scopes and Jira/Confluence site scopes inside one `manifest.yml` (`MANIFEST_INVALID_RULE`). Outbound `fetch()` or dynamic web triggers would also break **Runs on Atlassian**.

For Confluence + Jira on the same site, `manifest.yml` declares `app.compatibility` (`confluence.required: true`, `jira.required: false`) so both products share a **single installation ID**, a **single Forge SQL database**, and a **single `Drift` Rovo agent** (see [Spike S1](spikes/S1.md)).

Therefore, Drift isolates the site app (`manifest.yml`) and the Bitbucket companion app ([`bitbucket/`](../bitbucket/README.md)), with independent Forge SQL installations:
1. **In-Repo ADR Sync (Option D):** `bitbucket/` reads `docs/decisions/*.md` and `docs/adr/*.md` strictly from the PR's **destination branch** (`read:repository:bitbucket`, never the PR source commit) so unmerged PRs cannot tamper with the rules they are checked against.
2. **Inbound Static Bridge (`decision-bridge` on `bitbucket/`):** The replay-protected static webtrigger accepts HMAC-SHA256 signed Confluence decision snapshots into Bitbucket's workspace Forge SQL without opening outbound egress.
3. **Isolated Lifecycle Surfaces:** Bitbucket PR findings, Jira key references (`Referenced Jira issues: ...` in PR comments), and merged-PR ADR staleness stay inside the Bitbucket workspace app (without cross-writing into the separate site app's Jira database). Jira Done staleness, owner tasks, and Confluence bylines operate natively across the shared Confluence+Jira site installation.

## Grounding & Safety Guardrails

1. **Verbatim Quote Grounding:** Extracted decisions must pass `quoteAppearsIn(source_quote, pageText)` and reference real decision IDs (while AI-generated statement/explanation prose remains advisory). Decision IDs hash `pageId + normalised source_quote`, preserving dismissals, links, and supersession flags across unrelated page edits.
2. **Citation Grounding:** Checker & staleness outputs are dropped unless `decision_id` matches an existing candidate row and meets confidence thresholds.
3. **Atomic Idempotency:** Claim-first `INSERT IGNORE` primary keys (`claimFinding`, `claimAudit`) and content hashes (`pages.content_hash`, `issue_checks.content_hash`) guarantee retries never post duplicate Jira/PR comments or stale-owner tasks.
4. **Fail-Closed AuthZ & Warm-Container Isolation:** Settings always read directly from tenant-scoped Forge SQL (no module cache), migration readiness is keyed by `installationAri.installationId`, Confluence space+page visibility (`asUser()`), Jira (`getIssue(..., true)`), Bitbucket PRs (`canViewPullRequestAsUser`), dashboard/status metrics, `issue-panel`, and `dismiss-finding` fail closed on restricted or inaccessible targets. XML prompt-boundary tags inside untrusted page/issue/diff content are neutralized (`sanitizePromptText`).

