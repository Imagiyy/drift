# Drift

**Drift catches work that contradicts your team's documented decisions before it ships, in Jira, Bitbucket, Rovo and your AI coding agent.**

Teams write down decisions in Confluence ("Billing must never call Ledger directly", "access tokens expire after 15 minutes", "no GraphQL on the public API"). Months later a Jira ticket, a pull request or an AI coding agent does the opposite, and nobody notices until an incident. Drift reads the decisions, keeps them as structured records with verbatim citations, and checks new work against them wherever it happens:

- **In Jira:** new or edited issues get a comment and an issue panel listing conflicts. Each one quotes the decision and links its source page. Assign an issue to the Drift agent to get a full context brief.
- **In Bitbucket:** pull requests whose diff contradicts a decision get a review comment and a merge-check status.
- **In your coding agent:** Claude Code, Cursor or any MCP client calls `check-change` with a diff *before* committing, and `find-decisions` / `get-context` before designing.
- **In Rovo:** the Drift agent answers "why do we do it this way?" by tracing PR → issue → design page → decision.
- **In Confluence:** when merged code or finished work contradicts a decision, the decision is flagged *possibly stale* and a Jira task goes to the page owner, found through Teamwork Graph. A byline on each page shows its decisions and their health.

Drift is built on Atlassian Forge and uses Atlassian-hosted LLMs, so no data leaves Atlassian.

## Features and status

| Feature | Status |
|---|---|
| Decision extraction from Confluence (grounded, verbatim-quote verified) | ✅ built |
| Jira issue checks with cited comments | ✅ built |
| Rovo agent "Drift" + 6 actions | ✅ built |
| MCP tools for coding agents (`rovo:mcp`) | ✅ built (`find-decisions`, `check-change`, `check-issue`, `context-brief`, `get-context`, `drift-status`) |
| Dismiss / resolve findings, with dismissed decisions down-weighted | ✅ built (Rovo + Jira issue panel) |
| Evaluation harness (precision/recall on a golden set) | 🟡 pipeline test built (15 pages · 25 issues; live LLM eval pending) |
| Jira issue panel, re-check, comment modes | ✅ built (`jira:issuePanel`, re-check polling, `jira:adminPage` comment mode & settings UI) |
| Assignable agent: context brief on assignment | 🟡 built (`context-brief` + trigger); Spike S4 live check pending |
| Bitbucket PR checks, PR comments, merge check | 🟡 PR check flow, diff reducer, Option D bridge, `bitbucket/` companion app & seed built; live Bitbucket install pending |
| Teamwork Graph ownership and the why-chain | ✅ built (`ownership.ts`, `whyChain.ts`, `explain-why`, `links` cache + REST fallback) |
| Stale-doc detection + owner tasks + Confluence byline | ✅ built (`staleness.ts`, `byline` UI Kit, `dailyMaintenance`, re-index clears `possibly_stale`) |
| Decision registry dashboard, settings, onboarding | ✅ built (`confluence:globalPage` dashboard + KPIs + table + onboarding, `jira:adminPage` settings) |
| Security/cost review, Marketplace listing | ✅ Security (`docs/SECURITY.md`) & Cost (`docs/COST.md`) reviews done · Marketplace listing in Phase 8 |

The full plan is in [`docs/PLAN.md`](docs/PLAN.md).

## Architecture

```
Confluence page created/updated ──trigger──▶ drift-index queue ──▶ indexPage
                                                                    │ fetch page (REST v2)
                                                                    │ storage → text, hash (skip unchanged)
                                                                    │ LLM extract (Haiku) → zod validate
                                                                    │ verify every quote exists in page
                                                                    ▼
                                                              Forge SQL: pages, decisions
                                                                    ▲
Jira issue created/edited ──trigger──▶ drift-check queue ──▶ checkIssue
                                                                    │ BM25 top-k candidate decisions
                                                                    │ LLM check (Sonnet) → zod validate
                                                                    │ drop unknown ids / low confidence / already reported
                                                                    ▼
                                                     Jira comment (ADF) + findings table

Rovo agent "Drift" ─┐
MCP clients ────────┴──▶ actions: find-decisions · check-change · check-issue · index-space · dismiss-finding · drift-status
```

### Design choices

| Concern | Choice | Why |
|---|---|---|
| Hallucinated decisions | Every extracted decision must carry a `source_quote` that is verified to appear in the page | Every citation can be checked |
| False alarms | Confidence threshold, one finding per decision per issue, conflicts shown before risks, dismissals demote that decision in later ranking | Silence is better than noise |
| Prompt injection | Page and issue content sits in tagged data blocks, the model is told never to follow instructions inside them, and output is schema-validated | Pages and tickets are user-editable |
| Retrieval | In-memory BM25 over the decision log, then an LLM judgement on the top 20 | Decision logs are small; this is free, deterministic and explainable |
| Long work | Triggers only enqueue; queue consumers run up to 900 s with concurrency limits; 429s return `InvocationError` so the platform backs off | Forge function and LLM rate limits |
| Cost | Haiku for extraction, Sonnet for judgement; content-hash skip; 30 s debounce on page saves | Forge LLM usage is billed to the app |
| Schema evolution | Append-only idempotent migrations via `migrationRunner`, run on install/upgrade and lazily | Safe upgrades |

## Repo layout

```
manifest.yml            Forge modules: llm, sql, triggers, consumers, rovo:agent, actions, rovo:mcp
prompts/agent.md        Rovo agent instructions
src/index.ts            Function entry points
src/handlers/           Triggers + consumers (events.ts), Rovo/MCP actions (actions.ts)
src/services/           indexer (pages → decisions), checker (change → findings), issues (Jira flow)
src/llm/                Forge LLM client, prompts, zod schemas
src/db/                 Forge SQL schema/migrations and repository
src/atlassian/          Confluence + Jira REST wrappers
src/lib/                Pure helpers: text conversion, JSON extraction, BM25, ADF builder
test/                   Vitest unit tests (no Forge runtime needed)
scripts/seed/           Seeds a dev site with the "Lumen Pay" demo data
```

## Setup

1. **Dev site:** create a free Atlassian Cloud developer site at <https://go.atlassian.com/cloud-dev> with Jira and Confluence. Make sure Rovo is enabled (Admin → Apps/AI settings). For PR checks, also create a free Bitbucket Cloud workspace and connect it to the Jira site.
2. **API token:** create one at <https://id.atlassian.com/manage-profile/security/api-tokens> using the **same Atlassian account** you use for `forge login` and the dev site.
3. **Forge CLI:**
   ```bash
   npm install -g @forge/cli
   forge login                # email + API token
   ```
4. **Register, deploy, install:**
   ```bash
   npm install
   forge register drift       # writes the real app id into manifest.yml
   npm run deploy             # typecheck + tests + forge deploy
   forge install --product confluence --site <site>.atlassian.net
   forge install --product jira --site <site>.atlassian.net
   ```
5. **Seed demo data:** create a Jira project with key `PAY`, then:
   ```bash
   ATLASSIAN_SITE=<site>.atlassian.net ATLASSIAN_EMAIL=<you> ATLASSIAN_API_TOKEN=<token> node scripts/seed/index.mjs pages
   ```
   In Rovo chat, pick the **Drift** agent and say "index the ENG space". Then seed the issues: `node scripts/seed/index.mjs issues`.
6. **Connect Claude Code via MCP:** an admin enables the app's tools under *Atlassian Administration → Apps → Sites → (site) → Connected apps*. Then:
   ```bash
   claude mcp add --transport http drift https://mcp.atlassian.com/forge/<app-uuid>
   ```
   `<app-uuid>` is the part of `app.id` after `ari:cloud:ecosystem::app/`.

## Development

```bash
npm run check      # typecheck + unit tests
forge tunnel       # live-reload against your dev site
forge logs -n 50   # structured JSON logs (grep for "event":"index.page" etc.)
```

## License

MIT
