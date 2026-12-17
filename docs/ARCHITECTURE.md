# Drift Architecture

Drift runs **100% inside Atlassian Forge** (`nodejs22.x`), storing data in Forge SQL and invoking Atlassian-hosted Claude models via `@forge/llm` with zero external egress (**Runs on Atlassian**).

## System Overview

```text
                       ┌──────────────────── Forge Site App ("Drift") ────────────────────┐
  Confluence Events ──▶│ triggers/confluence ─▶ [drift-index] ─▶ indexer ─▶ Claude Haiku  │
  Jira Issue Events ──▶│ triggers/jira       ─▶ [drift-check] ─▶ checker ─▶ Claude Sonnet │
  Jira Assigned     ──▶│ triggers/jira       ─▶ [drift-brief] ─▶ brief   ─▶ Haiku+Sonnet  │
  Done / PR Merged  ──▶│ triggers/*          ─▶ [drift-stale] ─▶ staleness + owner Task   │
  Daily Schedule    ──▶│ scheduledTrigger    ─▶ maintenance (prune cache, sync bylines)   │
                       │                                                                  │
                       │ Forge SQL (MySQL): pages · decisions · findings · settings ·     │
                       │                    audit · links · issue_checks                  │
                       │                                                                  │
  Rovo Chat / Agent ──▶│ rovo:agent ("Drift") ─▶ 9 actions (read/trigger/update)            │
  Claude/Cursor MCP ──▶│ rovo:mcp ("drift-mcp") ─▶ 7 read-only tools (GET)                │
  UI Kit Surfaces   ──▶│ issuePanel · byline · globalPage dashboard · adminPage settings  │
  HMAC Sync Bridge  ◀──│ webtrigger (static) "decision-bridge"                            │
                       └──────────────────────────────────────────────────────────────────┘

                       ┌────────────── Companion Bitbucket App (bitbucket/) ──────────────┐
  Bitbucket PR      ──▶│ triggers/bitbucket ─▶ [drift-pr] ─▶ pullRequests + Option D ADRs │
  Merge Attempt     ──▶│ bitbucket:mergeCheck ─▶ fast Forge SQL conflict gate (no LLM)    │
                       └──────────────────────────────────────────────────────────────────┘
```

## Layering Rules (`AGENTS.md`)

Strict one-way dependencies keep business logic testable completely offline:
`handlers/ (triggers | consumers | actions | resolvers | webtriggers | scheduled)` → `services/` → `(atlassian | db/repo | llm | lib)`

- **`src/lib/`**: Pure deterministic modules with zero `@forge/*` dependencies (HTML/ADF conversion, chunking, BM25 ranking, diff noise reducer, Jira key extraction, HMAC verification, ADF/Markdown builders, time/JSON helpers).
- **`src/atlassian/`**: Thin product REST & Teamwork Graph wrappers (`confluence.ts`, `jira.ts`, `bitbucket.ts`, `teamworkGraph.ts`, `users.ts`).
- **`src/db/`**: Append-only MySQL migrations (`v001`–`v010` in `src/db/schema.ts`) and parameterised repositories (`src/db/repo/*`).
- **`src/llm/`**: `@forge/llm` wrapper (`client.ts`), XML-fenced prompt builders (`prompts/*`), and Zod output schemas (`schemas.ts`).

## Cross-Product Data Decision (§2.1 / Spike S2)

Per [Spike S2](spikes/S2.md), Atlassian Forge forbids mixing Bitbucket workspace scopes and Jira/Confluence site scopes inside one `manifest.yml` (`MANIFEST_INVALID_RULE`). Outbound `fetch()` or dynamic web triggers would also break **Runs on Atlassian**.

Therefore, Drift isolates the site app (`manifest.yml`) and the Bitbucket companion app ([`bitbucket/`](../bitbucket/README.md)):
1. **In-Repo ADR Sync (Option D):** `bitbucket/` reads `docs/decisions/*.md` and `docs/adr/*.md` directly from Bitbucket via `read:repository:bitbucket` and caches decisions in Forge SQL (`source_kind='repo'`).
2. **Inbound Static Bridge (`decision-bridge`):** The static web trigger accepts HMAC-SHA256 signed Confluence decision snapshots (`src/services/bridge.ts`, `src/lib/hmac.ts`) with zero outbound egress.

## Hallucination & Safety Guardrails

1. **Verbatim Quote Grounding:** Extracted decisions must pass `quoteAppearsIn(source_quote, pageText)`. Decision IDs hash `pageId + normalised source_quote`, preserving dismissals, links, and supersession flags across unrelated page edits.
2. **Citation Grounding:** Checker & staleness outputs are dropped unless `decision_id` matches an existing candidate row and meets confidence thresholds.
3. **Atomic Idempotency:** Claim-first `INSERT IGNORE` primary keys (`claimFinding`, `claimAudit`) and content hashes (`pages.content_hash`, `issue_checks.content_hash`) guarantee retries never post duplicate Jira/PR comments or stale-owner tasks.
4. **Object-Level AuthZ:** User-triggered resolvers and Rovo/MCP tools validate visibility via `api.asUser()` (Jira issue visibility, Confluence space visibility, Jira `ADMINISTER` permission on settings).

