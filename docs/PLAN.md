# Drift: implementation plan (Codegeist 2026)

> **One-liner:** Drift turns the decisions buried in Confluence into enforceable, cited records, and checks Jira issues, Bitbucket pull requests and AI coding agents against them before contradictions ship.

**Agents: start with [`AGENTS.md`](../AGENTS.md), then this plan, [`STRUCTURE.md`](STRUCTURE.md) (where files go), [`FORGE_REFERENCE.md`](FORGE_REFERENCE.md) (verified APIs) and [`LANE_PROMPTS.md`](LANE_PROMPTS.md) (kick-off prompts).**

This plan covers the **full scope** and is meant to be executed with AI coding agents (Claude Code / Gemini) working in parallel lanes. It is organised into phases. Each phase has goals, tasks, deliverables and acceptance criteria. Phases 0–1 come first and gate everything else; phases 2–6 run in parallel lanes; phases 7–8 close it out.

---

## 1. Product scope (full)

### 1.1 Capabilities

| #   | Capability                                                                                                                                                                      | Surfaces                                            | Bonus track it serves     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------- |
| C1  | **Decision extraction**: Confluence pages → structured, verbatim-cited decision records                                                                                         | Confluence trigger, admin "index space"             | core                      |
| C2  | **Jira issue checks**: comment on new/edited issues that contradict decisions                                                                                                   | Jira trigger, Jira comment, Jira issue panel        | core                      |
| C3  | **Bitbucket PR checks**: comment on PRs whose diff contradicts decisions                                                                                                        | Bitbucket trigger, PR comment, (PR merge check)     | core                      |
| C4  | **Coding-agent guardrail**: `check-change` / `find-decisions` tools for Claude Code, Cursor and any MCP client                                                                  | `rovo:mcp`                                          | **MCP server**            |
| C5  | **Rovo agent "Drift"**: "why is it like this?", "does this plan conflict?", triage                                                                                              | Rovo chat, Rovo Studio                              | **Rovo agent**            |
| C6  | **Assignable agent**: assign a Jira work item to Drift and it posts a context brief (relevant decisions, conflicts, owners, linked pages/PRs)                                   | Jira assignee = Drift agent                         | **Rovo/Assignable agent** |
| C7  | **Ownership and relationships**: who owns a decision, which team, which issues/PRs/pages relate                                                                                 | findings, briefs, stale-doc tasks                   | **Teamwork Graph API**    |
| C8  | **Stale-doc detection**: when completed Jira work contradicts a Confluence decision, flag it possibly stale and open an owner Jira task; merged PRs flag repo ADRs in Bitbucket | Jira transition, Confluence byline, Bitbucket merge | core + TWG                |
| C9  | **"Why" chain**: trace issue → design page → decision → owner & team (or Bitbucket PR/path locally)                                                                             | Rovo agent, MCP                                     | core + TWG                |
| C10 | **Trust loop**: dismiss/resolve findings in the UI; dismissed decisions are down-weighted; per-space settings and thresholds                                                    | Jira issue panel, admin page                        | core                      |
| C11 | **Decision registry dashboard**: all decisions, sources, owners, findings over time, stale count                                                                                | Confluence global page / admin page                 | core                      |
| C12 | **Marketplace-ready**: Runs on Atlassian, privacy/security docs, listing                                                                                                        | Atlassian Marketplace                               | **Marketplace**           |

### 1.2 Non-goals (avoid scope creep)

- Not a general Q&A bot over all docs; Drift only answers about _decisions_.
- No custom embeddings/vector DB in v1 (BM25 + LLM judgement is enough for decision-log sizes).
- No support for Server/Data Center.

### 1.3 Already built (commit `901f17b`)

C1, C2 (comment path), C4, C5, plus part of C10 (dismiss via Rovo action). 24 unit tests, CI, seed data. See `README.md`.

---

## 2. Architecture

```
                    ┌──────────────────────── Forge app "Drift" ────────────────────────┐
 Confluence ─events─▶ page-trigger ──▶ [drift-index] ──▶ indexer ──▶ Forge LLM (Haiku)   │
                    │                                       │                             │
 Jira ──────events─▶ issue-trigger ─▶ [drift-check] ──▶ checker ──▶ Forge LLM (Sonnet)   │
                    │                                       │                             │
 Bitbucket ─events─▶ pr-trigger ────▶ [drift-pr]   ──▶ pr-checker ─┘                      │
                    │                                       ▼                             │
                    │                    Forge SQL: pages · decisions · findings ·        │
                    │                               settings · links · audit              │
                    │                                       ▲                             │
                    │  Teamwork Graph API ◀── ownership / relationship resolver           │
                    │                                       │                             │
 Rovo chat ─────────▶ rovo:agent "Drift" ──▶ actions ───────┤                             │
 Jira assignee ─────▶ assignable agent   ──▶ actions ───────┤                             │
 Claude Code/Cursor ▶ rovo:mcp           ──▶ actions ───────┘                             │
 Jira issue panel / Confluence byline / admin dashboard (UI Kit) ──▶ resolvers ──▶ SQL     │
                    └──────────────────────────────────────────────────────────────────────┘
```

### 2.1 The cross-product data problem (decide in Phase 1)

Forge storage (including Forge SQL) is scoped to an **installation**. Confluence and Jira on one site may or may not share it, and a **Bitbucket workspace is a separate installation** from the Jira/Confluence site. C3 and C8 need Bitbucket to see decisions that were extracted from Confluence. The candidate designs, in order of preference:

| Option                                                                             | How                                                                                                                                   | Pros                                                         | Cons                                                                                                          |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| A. Shared install context                                                          | If Forge shares SQL between product installs in a "multi-product/cross-context" app                                                   | Simplest                                                     | May not be supported for Bitbucket                                                                            |
| B. Decision snapshot via Jira dev-info link                                        | PR mentions a Jira key → the site install fetches the PR diff through Bitbucket's API with an app/system token                        | Keeps one DB                                                 | Needs a Bitbucket credential on the site side (egress, so loses "Runs on Atlassian")                          |
| C. Bitbucket install queries the site install through an authenticated web trigger | Bitbucket function calls the site install's web trigger with an HMAC-signed request                                                   | Clean separation; one source of truth                        | Requires external fetch permission to the web trigger URL; check that it still qualifies as Runs on Atlassian |
| D. Repo-local decisions plus a synced copy                                         | Bitbucket install indexes `docs/decisions/*.md` (ADRs in the repo) and also receives a periodic decision export from the site install | Works offline from the site; ADRs-in-repo is a real practice | Two indexes                                                                                                   |

**Default plan: C, with D as the fallback.** Spike S2 decides this.

### 2.2 Data model (target)

| Table       | Purpose                                 | New columns vs today                                                                                                  |
| ----------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `pages`     | indexed source pages                    | `team_id`, `owner_team_name`                                                                                          |
| `decisions` | decision records                        | `status` (`active`/`possibly_stale`/`superseded`), `stale_reason`, `stale_since`, `source_kind` (`confluence`/`repo`) |
| `findings`  | conflicts/risks found                   | `target_type` adds `bitbucket-pr`, `context` (JSON: repo, PR id, file paths)                                          |
| `settings`  | per-installation config                 | new: watched spaces, thresholds, comment mode (comment/panel-only), models                                            |
| `links`     | relationship cache (issue↔page↔PR↔team) | new; filled from Teamwork Graph and PR/issue references                                                               |
| `audit`     | who dismissed/resolved/changed what     | new                                                                                                                   |

### 2.3 Contracts that parallel agents must not break

- `src/db/repo.ts` row types and function signatures (change through migrations only, append-only)
- `src/services/checker.ts`: `checkChange(kind, text)` → `CheckOutcome`
- Action input/output JSON shapes (the MCP clients depend on them)
- `src/config.ts` keys

Any change to these goes in its own small PR, merged first, before the dependent work.

---

## 3. Phases

### Phase 0: Accounts and environment (half a day, **you**, not agents)

| #    | Task                                                                                                                                                                                                             | Done?                                                                  |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 0.1  | Register on the Codegeist 2026 Devpost page; read the rules, judging criteria, deadline (note the time zone) and what the submission form requires (video length, repo access, test site/credentials for judges) | ☐                                                                      |
| 0.2  | Developer site at <https://go.atlassian.com/cloud-dev> with **Jira, Confluence, Jira Service Management** (optional)                                                                                             | ✅ (`<dev-site>.atlassian.net`)                                    |
| 0.3  | **Rovo enabled** on the site (Admin → Rovo/AI settings). Confirm you can open Rovo chat and Rovo Studio                                                                                                          | ✅                                                                     |
| 0.4  | **Bitbucket Cloud workspace** (free) with one demo repo `lumen-payments`; link it to the Jira site (Jira → Apps → Bitbucket) so PRs show on issues                                                               | 🟡 Workspace `<workspace>` created; repo/link & `.env` pending      |
| 0.5  | API token for the **same Atlassian account** as `forge login`; save it in a password manager, never in the repo                                                                                                  | ☐                                                                      |
| 0.6  | Node ≥ 22.23.4 ✅, Forge CLI 16.x ✅, `forge login` ✅, `forge register` ✅                                                                                                                                      | ✅                                                                     |
| 0.7  | `npm install` → `npm run deploy` (typecheck + tests + `forge deploy`)                                                                                                                                            | ✅                                                                     |
| 0.8  | `forge install --product confluence --site <site>` and `forge install --product jira --site <site>` (the commands prompt; run them in your own terminal)                                                         | ✅                                                                     |
| 0.9  | `forge install list` shows both installs; `forge logs -e development` shows `db.migrated`                                                                                                                        | ✅                                                                     |
| 0.10 | Create Jira project **PAY** (Scrum template) and run `node scripts/seed/index.mjs pages`                                                                                                                         | ✅                                                                     |
| 0.11 | Commit the registered `manifest.yml` and push                                                                                                                                                                    | ✅                                                                     |
| 0.12 | Marketplace **partner/vendor profile** at developer.atlassian.com/console (needed for listing; approval can take days, so start now)                                                                             | 🟡 Developer Space `Drift_Dev_Env` exists; Marketplace publish pending |
| 0.13 | Claude Code set up in the repo (`cd ~/Downloads/DevPost/drift && claude`); optionally connect the Forge docs MCP server so agents use current Forge docs                                                         | ✅                                                                     |

**Exit criteria:** the app is installed in Jira and Confluence, migrations have run, and the seed pages exist.

---

### Phase 1: Platform spikes (day 1, **must finish before phases 3–5 commit to a design**)

Each spike is time-boxed to about 1–2 hours, produces a note in `docs/spikes/SX.md`, and ends in a go/no-go.

| Spike | Question                                                                                                                       | How to test                                                                                         | Fallback if no                                                                            |
| ----- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| S1    | Do the Confluence and Jira installs on one site share Forge SQL?                                                               | Index a page through the Confluence trigger, then call `drift-status` from a Jira-context action    | ✅ Shared SQL + single agent verified live with `app.compatibility` (`v4.0.0`, `docs/spikes/S1.md`) |
| S2    | Can the Bitbucket install reach the decision index? (options A/C/D in §2.1)                                                    | Install in the workspace; try the shared SQL read, then the web-trigger call                        | ✅ Option D + static `decision-bridge` + `bitbucket/` companion app (`docs/spikes/S2.md`) |
| S3    | Bitbucket PR events + diff fetch + PR comment as app                                                                           | `avi:bitbucket:created:pullrequest` → `GET .../pullrequests/{id}/diff` → `POST .../comments`        | Comment with a Bitbucket Code Insights report instead                                     |
| S4    | **Assignable agent**: what manifest/config lets a Rovo agent be assigned a Jira work item, and what event/payload does it get? | Check current docs + Rovo Studio; assign a test issue                                               | Jira automation rule: "on assign to Drift user → invoke agent"                            |
| S5    | **Teamwork Graph API** from Forge: which queries are available (page owner → team, issue ↔ page ↔ PR links), and what scopes?  | Query one page's owner/team and one issue's related entities                                        | ✅ Verified live (`v4.1.0`, `drift_userTeams` + REST fallback, `docs/spikes/S5.md`)       |
| S6    | `rovo:mcp` external access works from Claude Code (admin toggle, OAuth, tool call)                                             | `claude mcp add --transport http drift https://mcp.atlassian.com/forge/<uuid>`, call `drift-status` | Demo the MCP tools inside Rovo Studio's custom agent                                      |
| S7    | Rovo action `context` shape (where `accountId` and the product context live)                                                   | Log it from one action                                                                              | Already handled defensively                                                               |
| S8    | Forge LLM budget: measure the tokens and cost of indexing 6 pages and checking 8 issues                                        | Read the `llm.call` usage logs                                                                      | ✅ Verified (`docs/spikes/S8.md`)                                                         |
| S9    | Runs on Atlassian eligibility of the final architecture (no egress)                                                            | `forge eligibility` / developer console                                                             | ✅ Eligible (`4.1.0` checked, `docs/spikes/S9.md`)                                        |

**Exit criteria:** every spike has a decision recorded, and §2.1 has its final option chosen.

---

### Phase 2: Core engine hardening (lane A, days 1–2)

| #   | Task                                                                                                                   | Acceptance                                                                  |
| --- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 2.1 | **Evaluation harness** `eval/run.ts`: runs extraction and checking on the golden set and reports precision/recall      | 🟡 Pipeline harness built (`eval/run.ts`); live LLM eval pending tunnel run |
| 2.2 | Expand the golden set: 15 pages (ADRs, runbooks, API guides, noise pages) and 25 issues, about 40% of them controls    | ✅ `eval/golden/*`                                                          |
| 2.3 | Prompt tuning: extraction (handles "superseded", "proposed" and tables) and checking (near-misses, partial compliance) | 🟡 Prompts tuned; live eval baseline pending                                |
| 2.4 | Chunking for long pages (> `maxPageChars`): split by heading, extract per chunk, merge and deduplicate                 | ✅ `src/lib/chunk.ts`                                                       |
| 2.5 | Supersession: a newer decision on the same topic marks the old one `superseded`                                        | ✅ `v007` + `supersession.ts`                                               |
| 2.6 | Settings table + `getSettings()` with defaults (watched spaces, thresholds, comment mode)                              | ✅ `v004` + `settings.ts`                                                   |
| 2.7 | Audit table and writes on dismiss/resolve/settings change                                                              | ✅ `v005` + `audit.ts`                                                      |
| 2.8 | Retry/idempotency review: duplicate queue deliveries never double-comment                                              | ✅ Claim-first SQL + hash skip                                              |

---

### Phase 3: Jira experience and assignable agent (lane B, days 2–4)

| #   | Task                                                                                                                                             | Acceptance                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| 3.1 | **Jira issue panel** (UI Kit, `jira:issuePanel`): list findings with the decision, quote, link, confidence, and **Dismiss / Resolve** buttons    | ✅ Built                                                        |
| 3.2 | "Re-check now" button on the panel                                                                                                               | ✅ Built (auto-polls after queue)                               |
| 3.3 | Comment mode setting: `comment` (default) / `panel-only` for noise-sensitive teams                                                               | ✅ Backend + Settings UI (`jira:adminPage`)                     |
| 3.4 | **Assignable agent**: context brief on assignment + `context-brief` action                                                                       | 🟡 Built; needs Spike S4 live verification on Work-item surface |
| 3.5 | Transition hook: when an issue with an open _conflict_ finding moves to Done, ask in a comment whether the decision should be updated (feeds C8) | ✅ Built                                                        |
| 3.6 | Rovo agent prompt v2: covers the brief, why-chain and dismissal flows; conversation starters updated                                             | ✅ Built                                                        |

---

### Phase 4: Code: Bitbucket PRs and coding agents (lane C, days 2–4)

| #   | Task                                                                                                                                     | Acceptance                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 4.1 | Bitbucket install + `avi:bitbucket:created/updated:pullrequest` triggers → `drift-pr` queue                                              | 🟡 Handler + `bitbucket/manifest.template.yml` built; register & install in Bitbucket to test live |
| 4.2 | Diff fetch and **diff reducer**: drop lockfiles and generated/binary files, keep hunks with context, cap the size and summarise the rest | ✅ `src/lib/diff.ts` + unit tests                                                                  |
| 4.3 | PR check through the chosen §2.1 option; PR comment with findings (Markdown), deduplicated per PR + decision                             | ✅ `src/services/pullRequests.ts` + `src/services/bridge.ts`                                       |
| 4.4 | Optional **merge check / Code Insights report** (`bitbucket:mergeCheck` or reports API) showing the Drift status on the PR               | 🟡 `mergeCheck` built (`bitbucket/`); pending Bitbucket install live check                         |
| 4.5 | Jira key in the PR title/branch → surface referenced Jira issues (`PAY-*`) in the PR comment and context JSON                            | ✅ `src/lib/keys.ts` + PR comment citations                                                        |
| 4.6 | MCP polish: tool descriptions tuned for coding agents; a `get-context` tool returning the decisions plus the why-chain for a path/topic  | ✅ `get-context` action & `rovo:mcp` tool                                                          |
| 4.7 | `docs/CODING_AGENTS.md`: copy-paste `CLAUDE.md` / Cursor rules snippet: "before committing, call drift check-change with the diff"       | ✅ `docs/CODING_AGENTS.md`                                                                         |
| 4.8 | Seed repo script: creates `lumen-payments` with 3 branches/PRs (2 conflicting, 1 clean)                                                  | ✅ `demo-repo/` + `scripts/seed/bitbucket.mjs`                                                     |

---

### Phase 5: Context graph and stale docs (lane D, days 3–5)

| #   | Task                                                                                                                                                                                                  | Acceptance                                                                                                                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 5.1 | Teamwork Graph resolver (from S5): page → owner → team; issue ↔ page ↔ PR relationships; cached in `links` with a TTL                                                                                 | ✅ `ownership.ts` + `links.ts` (`v006`, `v010`) + REST fallback                                                            |
| 5.2 | Why-chain service: given an issue/PR/file path, walk the links to the design pages and their decisions                                                                                                | ✅ `whyChain.ts` + `explain-why` Rovo/MCP action                                                                           |
| 5.3 | **Stale-doc detection**: on issue Done with a conflict (site app), mark decision `possibly_stale` and notify owner; on PR merged (`bitbucket/`), mark repo ADR `possibly_stale` and comment on the PR | 🟡 Site path live-ready; `bitbucket/` merged-PR `stale-consumer` built & mock-tested only (live Bitbucket install pending) |
| 5.4 | Stale task creation: Jira task assigned to the page owner (TWG/REST), routing dynamically via settings/site project lookup; deduplicated                                                              | ✅ `ensureStaleDecisionTask` (`claimAudit` deduplicated)                                                                   |
| 5.5 | **Confluence byline** (`confluence:contentBylineItem`): "Drift: 4 decisions · 1 possibly stale" with a popup listing them                                                                             | ✅ `byline` UI Kit + `contentPropertyKey` sync                                                                             |
| 5.6 | Updated quote replaces stale row as `active` cleanly; explicit byline review clears remaining `possibly_stale` flags                                                                                  | ✅ `replacePageDecisions` (`clearAllStale` opt-in) + unit test                                                             |

---

### Phase 6: Product surface and onboarding (lane E, days 4–5)

| #   | Task                                                                                                                                                                                                                          | Acceptance                                                              |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 6.1 | **Decision registry dashboard** (`confluence:globalPage` or `jira:adminPage`, UI Kit): searchable table of decisions with source, owner, status, findings count; KPI tiles (decisions, open conflicts, stale, dismissal rate) | ✅ `confluence:globalPage` (`dashboard` UI Kit + KPIs + `DynamicTable`) |
| 6.2 | Settings page: watched spaces, thresholds, comment mode, model choice                                                                                                                                                         | ✅ `jira:adminPage` (`settings` UI Kit + admin authz + audit)           |
| 6.3 | First-run onboarding: empty state → "Pick spaces to index" → progress → done                                                                                                                                                  | ✅ `DriftEmptyState` + space picker + progress polling                  |
| 6.4 | App icon, agent icon, consistent naming/copy                                                                                                                                                                                  | ✅ `static/icons/drift*.svg` + consistent manifest/UI copy              |

---

### Phase 7: Quality, security, cost (lane F, continuous; final pass on day 6)

| #   | Task                                                                                                                                                                                                                                                                  | Acceptance                                                                                            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 7.1 | Unit tests for every pure module; integration tests for services with mocked Forge APIs                                                                                                                                                                               | ✅ 28 test files · 136 tests passing (lib 95.4% / services 90.7% stmt coverage; `test/integration/*`) |
| 7.2 | ESLint + Prettier + `forge lint` in a pre-commit hook; CI green on every PR                                                                                                                                                                                           | ✅ `.husky/pre-commit` (`core.hooksPath`) + `.github/workflows/ci.yml`                                |
| 7.3 | **Security review** (Claude Code `forge-security-review` skill): authz on actions (user permissions vs `asApp`: e.g. `check-issue` must not leak issues the user can't see; use `asUser` where appropriate), prompt-injection paths, web-trigger HMAC, minimal scopes | ✅ `docs/SECURITY.md` + FSRT/OpenGrep/npm-audit + `asUser` space/index hardening                      |
| 7.4 | **Cost review** (`forge-cost-optimizer` skill): invocation counts, LLM tokens per page/issue, debounce, caching                                                                                                                                                       | ✅ `docs/COST.md` grounded in Spike S8 measurements                                                   |
| 7.5 | Observability: structured logs on every path, error-rate check in `forge logs`, a `drift-status` health section                                                                                                                                                       | ✅ Structured JSON logs + `drift-status` `health` metrics breakdown                                   |
| 7.6 | Load sanity: index 200 pages and 100 issues through the queue without 429 failures (backoff works)                                                                                                                                                                    | ✅ Verified in offline burst/429 test (`test/integration/indexAndCheck.test.ts`); live burst optional |
| 7.7 | `forge-app-review` skill pre-release pass                                                                                                                                                                                                                             | ✅ Verified manifest wiring, resolvers, checks, `forge lint`, and `forge eligibility`                 |

---

### Phase 8: Marketplace, demo, submission (days 5–7)

| #   | Task                                                                                                                                                                                    | Acceptance                                                                              |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 8.1 | `forge deploy -e production`; install production on the demo site                                                                                                                       | ✅ Deployed `2.0.0` to `production` (Runs on Atlassian eligible); judge Sharing link pending in Developer Console |
| 8.2 | Marketplace listing: name, tagline, description, 3–5 screenshots, icon, privacy policy (GitHub page), data-residency/Runs-on-Atlassian notes, support contact, security self-assessment | 🟡 Listing/privacy/security drafts & 5 screenshots staged (`marketplace/`); Marketplace submission pending |
| 8.3 | Docs: README (done), ARCHITECTURE.md with the diagram image, SECURITY.md, COST.md, CODING_AGENTS.md, CHANGELOG                                                                          | ✅ All docs + ADRs + `CHANGELOG.md` complete                                            |
| 8.4 | Demo site reset script: wipe + reseed in one command so judges can try it                                                                                                               | ✅ `node --env-file=.env scripts/seed/index.mjs reset`                                  |
| 8.5 | **Demo video ≤ 3 min** (script in §5); record at 1080p, captions, no dead air                                                                                                           | 🟡 Local 1080p video + SRT ready (`2:51.7`); public YouTube upload pending              |
| 8.6 | Devpost write-up: problem, what it does, how it's built, challenges, what's next, the bonus tracks claimed with evidence for each                                                       | 🟡 Draft updated (`docs/DEVPOST.md`); Devpost submission pending                        |
| 8.7 | Make the GitHub repo public; tag `v1.0.0`                                                                                                                                               | ✅ Public repo & `v1.0.0` tagged/pushed                                                 |
| 8.8 | Submit **at least 6 hours before the deadline**                                                                                                                                         | ☐ Pending browser Sharing link, YouTube upload & Devpost submit                         |

---

## 4. Schedule with parallel agent lanes

| Day | You (integrator)                             | Lane A: engine                   | Lane B: Jira/agent   | Lane C: Bitbucket/MCP | Lane D: graph/stale | Lane E: UI   |
| --- | -------------------------------------------- | -------------------------------- | -------------------- | --------------------- | ------------------- | ------------ |
| 0   | Phase 0                                      | –                                | –                    | –                     | –                   | –            |
| 1   | Run spikes S1–S9, decide §2.1                | 2.1 eval harness, 2.2 golden set | S4 spike             | S2/S3 spikes          | S5 spike            | –            |
| 2   | Review/merge, migrations v004–v006           | 2.3–2.5                          | 3.1–3.3              | 4.1–4.3               | 5.1                 | 6.1 skeleton |
| 3   | Review/merge, demo dry run #1                | 2.6–2.8                          | 3.4 assignable agent | 4.4–4.6               | 5.2–5.4             | 6.1–6.2      |
| 4   | **Feature freeze at end of day**, dry run #2 | eval tuning                      | 3.5–3.6              | 4.7–4.8               | 5.5–5.6             | 6.3–6.4      |
| 5   | Marketplace listing (8.2), docs              | 7.x                              | 7.x bug fixes        | 7.x                   | 7.x                 | screenshots  |
| 6   | Security/cost/app review, record video       | fixes                            | fixes                | fixes                 | fixes               | fixes        |
| 7   | Devpost write-up, submit early               | –                                | –                    | –                     | –                   | –            |

**The one rule:** after the end of day 4, only bug fixes, polish and submission work.

## 5. Demo script (≤ 3 minutes)

1. **0:00 Problem (15 s).** "Teams write decisions down. Then tickets, PRs and AI agents contradict them, and nobody notices until production."
2. **0:15 Indexing (20 s).** Confluence ADR-004 with the byline "Drift: 3 decisions". Dashboard: 18 decisions across 6 pages.
3. **0:35 Jira (35 s).** Create "Billing: call Ledger REST API directly". The Drift comment appears with the quote and link; the issue panel shows Dismiss/Resolve.
4. **1:10 Assignable agent (20 s).** Assign an issue to Drift and a context brief appears with decisions, owners and linked pages.
5. **1:30 Coding agent via MCP (35 s).** In Claude Code: "add MongoDB for onboarding docs". Claude calls Drift, sees the ADR-001 conflict, and proposes a JSONB column instead.
6. **2:05 Bitbucket (20 s).** A PR adding token TTL = 24 h gets a Drift comment and a failed merge check.
7. **2:25 Stale docs (20 s).** Moving the conflicting Jira issue to Done flags the Confluence decision "possibly stale" and opens an owner task (Teamwork Graph) until the decision is updated or marked reviewed.
8. **2:45 Trust and architecture (15 s).** Verbatim-quote grounding, dismiss learning, Atlassian-hosted LLMs, no egress.

## 6. How to run the AI agents

- **One lane = one git worktree + branch + PR.** Example: `git worktree add ../drift-laneC -b lane-c/bitbucket`, then start Claude Code in that folder.
- **Kick-off prompt per lane:** "Read `docs/PLAN.md` §2.3 contracts and Phase N. Implement tasks N.x–N.y. Don't change contract files except via a separate PR. Add tests. Run `npm run check`. Open a PR with a summary and test evidence."
- **Use the Forge skills** available in Claude Code: `forge-app-builder` (features), `forge-debugger` (broken deploys), `forge-security-review`, `forge-cost-optimizer` and `forge-app-review` (phase 7).
- **Only you deploy.** Agents run `npm run check` and `forge lint`; you merge, then `forge deploy` once and test on the site. Use `forge tunnel` for fast iteration.
- **Merge order:** contract/migration PRs → engine → lanes. Rebase lanes daily.
- **Daily:** run the eval harness and the demo script; anything broken becomes the next morning's first task.

## 7. Risks

| Risk                                                    | Likelihood | Impact | Mitigation                                                               |
| ------------------------------------------------------- | ---------- | ------ | ------------------------------------------------------------------------ |
| Bitbucket can't read the site's decision index          | Medium     | High   | Spike S2 on day 1; options C/D                                           |
| Assignable-agent API is limited or in preview           | Medium     | Medium | Automation-rule fallback (S4)                                            |
| Teamwork Graph API coverage is limited                  | Medium     | Medium | REST fallbacks (S5)                                                      |
| LLM cost quota ($1/h for unpaid apps) throttles testing | High       | Medium | Haiku for most calls, content-hash skip, small eval set, backoff         |
| Rovo not enabled on the dev site                        | Low        | High   | Check in Phase 0.3                                                       |
| Marketplace review not done before the deadline         | High       | Low    | Submit the listing on day 5; "submitted" is usually enough               |
| Parallel agents create merge chaos                      | Medium     | Medium | Contracts first, small PRs, daily rebase, single deployer                |
| False positives in the demo                             | Medium     | High   | Golden set + eval harness + thresholds; rehearse on a freshly reset site |
