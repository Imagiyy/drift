# Drift Cost & Consumption Analysis

Based on Atlassian's Forge cost optimization principles and live token/latency telemetry recorded in [`docs/spikes/S8.md`](spikes/S8.md).

---

## 1. Cost Profile & Live LLM Measurements

Unpaid Forge apps operate inside an Atlassian LLM usage quota (~`$1.00/hour` per site). Drift minimizes LLM, invocation, DB, and log consumption at every layer:

| Operation | Model | Observed Tokens (`docs/spikes/S8.md`) | Observed Latency | Invoked When |
|---|---|---|---|---|
| **Page extraction** (`indexDocument`) | `claude-haiku-5-5` | `~806–2,103` tokens/page (`710–952` in, `11–124` out on noise pages, `558–1,310` out on ADR pages) | `1.09s–5.00s` | Only on new/changed Confluence page content hash |
| **Issue contradiction check** (`checkIssue`) | `claude-sonnet-5-5` | `~1,195–2,689` tokens/issue (`1,153–2,231` in, `10` out clean controls, `223–551` out flagged) | `0.49s–3.76s` | Only on new issues or watched field edits (`summary`, `description`, `labels`) with changed text hash |
| **PR diff check** (`checkPullRequest`) | `claude-sonnet-5-5` | Bounded by `reduceDiff` (`<= 25` files, `<= 1,200` lines) + top-20 BM25 decisions | — | Only when reduced PR text hash changes |
| **Supersession / Stale check** | `Haiku` / `Sonnet` | Conditional: `detectAndMarkSupersessions` runs only when decisions exist from other pages; `evaluateStalenessForIssue` runs only when an issue moved to Done already has conflict findings | — | High-signal transitions only |
| **UI Panel / Dashboard / Byline / Merge Check** | **None (0 LLM tokens)** | `0` LLM tokens | SQL read only (`< 50ms` queries) | On view |

---

## 2. Implemented Cost Controls

1. **No LLM in triggers or UI resolvers:** All UI Kit panels (`issuePanel`, `byline`, `dashboard`, `settings`) and `bitbucket:mergeCheck` serve strictly from indexed Forge SQL rows. Explicit "Re-check now" / "Re-index" actions enqueue background jobs cleanly.
2. **Tiered model routing:**
   - **Haiku (`claude-haiku-5-5`)**: Extraction, supersession comparison, and context brief synthesis (cheaper & fast).
   - **Sonnet (`claude-sonnet-5-5`)**: Final contradiction/stale judgement (`checkChange`, `staleness`).
   - Admins can adjust both models in **Drift Settings** (`jira:adminPage`).
3. **Aggressive unchanged-work skips:**
   - **Confluence (`pages.content_hash`):** Re-saves that don't change extracted plain text or title exit before chunking or calling the LLM.
   - **Jira (`issue_checks.content_hash`):** Duplicate webhook deliveries or metadata-only updates skip LLM calls completely.
   - **Bitbucket PRs (`issue_checks` `pr:<targetId>`):** Unchanged reduced diffs skip re-evaluation.
   - **Triggers (`filter.ignoreSelf: true` + field watch):** Jira trigger suppresses app-generated comment/update loops and ignores non-content edits (assignee/priority tweaks without description/summary/label edits).
4. **Input & candidate bounds:**
   - `CONFIG.maxPageChars` = `60,000` (split by heading into bounded chunks).
   - `CONFIG.maxChangeChars` = `40,000`.
   - `reduceDiff` (`src/lib/diff.ts`) strips lockfiles (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, etc.), build/minified artifacts, and binary patches, then caps kept diffs at `25` files / `1,200` lines.
   - `selectCandidates` ranks via free in-memory BM25 down to top `20` active decisions (`dismissalCounts` demote false-positive decisions).
5. **Queue debounce & rate-limit resilience:**
   - Trigger pushes debounce bursts (`30s` pages, `20s` issues, `10s` Done/PRs, `5s` briefs) and cap queue concurrency (`index: 3`, `check: 3`, `brief: 2`, `pr: 2`, `stale: 2`).
   - `enqueuePages` batches up to `50` events per `@forge/events` `Queue.push` call (reducing queue API overhead `50x` for large spaces).
   - `retryFor()` returns `InvocationError` with `120s` backoff on HTTP `429` / `RATE_LIMIT_EXCEEDED` / `FORGE_LLMS_USAGE_QUOTA_EXCEEDED` and `30s` backoff on transient failures.
6. **Storage & scheduled trigger hygiene:**
   - `dailyMaintenance` runs once per `day` (not `fiveMinute`/`hour`), prunes expired `links` rows (`24h` TTL), refreshes page metadata without invoking the LLM, and deduplicates tasks via `claimAudit`.
   - Structured logs emit only short IDs, counts, and elapsed `ms` — never large document bodies or diffs.

---

## 3. Scaling Estimates (Headroom Check)

- **Seeding full demo workspace (7 pages + 8 issues):** `~20k–28k` total tokens (`< $0.05`, finishing well under 1 minute).
- **200-page space initial index:** At ~1,500 avg tokens/page (`~300k` Haiku tokens), batched in `4` queue pushes (`50` each) at concurrency `3` with `120s` 429 backoff; subsequent edits cost `0` tokens on unchanged pages.
- **100-issue Jira burst:** At ~2,000 avg tokens/issue (`~200k` Sonnet tokens) bounded at concurrency `3`; duplicate webhooks/re-saves hit `issue_checks` and consume `0` LLM tokens.

