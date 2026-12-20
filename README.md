# Drift

**Drift catches work that contradicts your team's documented decisions before it ships, in Jira, Bitbucket, Rovo and your AI coding agent.**

Teams write down decisions in Confluence ("Billing must never call Ledger directly", "access tokens expire after 15 minutes", "no GraphQL on the public API"). Months later a Jira ticket, a pull request or an AI coding agent does the opposite, and nobody notices until an incident. Drift reads the decisions, keeps them as structured records with verbatim citations, and checks new work against them wherever it happens:

- **In Jira:** new or edited issues get a comment and an issue panel listing conflicts. Each one quotes the decision and links its source page. Assign an issue to the Drift agent to get a full context brief.
- **In Bitbucket (companion app):** pull requests whose diff contradicts destination-branch ADRs (`docs/decisions/*.md` / `docs/adr/*.md`) or decision snapshots pushed by a signed sync job (`scripts/bridge/sync.mjs`) get a review comment (noting any referenced Jira keys) and a merge-check status.
- **In your coding agent:** Claude Code, Cursor or any MCP client calls `check-change` with a diff *before* committing, and `find-decisions` / `get-context` before designing.
- **In Rovo:** the Drift agent answers "why do we do it this way?" by tracing Jira issue → linked Confluence design page → decision → owner & team.
- **In Confluence:** when finished Jira work contradicts a decision, the decision is flagged *possibly stale* and a Jira task goes to the page owner, found through Teamwork Graph. A byline on each page shows its decisions and their health. (Inside the isolated Bitbucket companion app, merged PRs flag repo decisions stale and post a PR follow-up comment.)

Drift is built on Atlassian Forge and uses Atlassian-hosted LLMs, so no data leaves Atlassian.

## Features and status

| Feature | Status |
|---|---|
| Decision extraction from Confluence (grounded, verbatim-quote verified) | ✅ built |
| Jira issue checks with cited comments | ✅ built |
| Rovo agent "Drift" + 9 actions | ✅ built (`prompts/agent.md`, 9 Rovo actions incl. `explain-why`, `get-context`, `context-brief`) |
| MCP tools for coding agents (`rovo:mcp`) | ✅ built (`find-decisions`, `check-change`, `check-issue`, `context-brief`, `explain-why`, `get-context`, `drift-status`); covers Jira/Confluence decisions — PR findings are isolated in the companion app |
| Dismiss / resolve findings, with dismissed decisions down-weighted | ✅ built (Rovo + Jira issue panel) |
| Evaluation harness (precision/recall on a golden set) | 🟡 offline pipeline regression test built (15 pages · 25 issues); live LLM eval endpoint not wired |
| Jira issue panel, re-check, comment modes | ✅ built (`jira:issuePanel`, re-check polling, `jira:adminPage` comment mode & settings UI) |
| Assignable agent: context brief on assignment | 🟡 partial (`context-brief` action + assignment trigger; Rovo assignable-agent config unverified per `docs/FORGE_REFERENCE.md` S4) |
| Bitbucket PR checks, PR comments, merge check | 🟡 Companion `bitbucket/` app (destination-branch ADRs + `mergeCheck` + PR comments; live Bitbucket install/lint pending) |
| Teamwork Graph ownership and the why-chain | ✅ built (`ownership.ts`, `whyChain.ts`, `explain-why` for Jira issues/files/decisions, `links` cache + REST fallback) |
| Stale-doc detection + owner tasks + Confluence byline | ✅ built (`staleness.ts`: Jira Done → owner task + Confluence byline; Bitbucket merged PR → workspace SQL stale + PR comment) |
| Decision registry dashboard, settings, onboarding | ✅ built (`confluence:globalPage` dashboard + KPIs + table + onboarding, `jira:adminPage` settings) |
| Security/cost review, Marketplace listing | ✅ Security (`docs/SECURITY.md`), Cost (`docs/COST.md`), production `2.0.0` deployed (`Runs on Atlassian`), Marketplace & Devpost drafts ready · browser Sharing link / YouTube / Marketplace submit pending |

The full plan is in [`docs/PLAN.md`](docs/PLAN.md).

## Architecture

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full architecture, [`bitbucket/`](bitbucket/README.md) cross-install design, and Forge SQL tables.

### Design choices

| Concern | Choice | Why |
|---|---|---|
| Hallucinated citations | Every extracted decision must carry a `source_quote` verified verbatim in the source page, and findings must cite existing decision IDs | Citations are verifiable (AI summaries/explanations remain advisory) |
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
src/handlers/           Triggers, consumers, Rovo/MCP actions, UI resolvers, webtrigger, scheduled
src/services/           indexer, checker, issues, pullRequests, bridge, brief, ownership, staleness, whyChain, settings, supersession
src/llm/                Forge LLM client, prompts, zod schemas
src/db/                 Forge SQL schema/migrations and repository
src/atlassian/          Confluence, Jira, Bitbucket, Teamwork Graph, and user REST wrappers
src/lib/                Pure helpers: text conversion, JSON extraction, BM25, diff reducer, HMAC, ADF/Markdown builders
src/frontend/           UI Kit panels, byline popup, decision registry dashboard, admin settings
bitbucket/              Companion Bitbucket Forge app (S2 scope isolation + Option D ADR bridge)
test/                   Vitest unit & integration tests (offline, mocked Forge SDKs)
eval/                   Evaluation golden set & offline pipeline regression harness
scripts/seed/           Seeds or resets a dev site with the "Lumen Pay" demo data
scripts/bridge/         Signed snapshot sender for the companion Bitbucket webtrigger
scripts/forgeLint.mjs   Runs forge lint and allows only a pending major-version approval
```

## Setup

1. **Dev site:** create a free Atlassian Cloud developer site at <https://go.atlassian.com/cloud-dev> with Jira and Confluence. Make sure Rovo is enabled (Admin → Apps/AI settings). For PR checks, also create a free Bitbucket Cloud workspace and connect it to the Jira site.
2. **API token:** create one at <https://id.atlassian.com/manage-profile/security/api-tokens> using the **same Atlassian account** you use for `forge login` and the dev site.
3. **Forge CLI:**
   ```bash
   npm install -g @forge/cli
   forge login                # email + API token
   ```
4. **Deploy, install (the repo already contains `app.id`; only run `forge register` when deploying a fresh fork):**
   ```bash
   npm install
   npm run deploy             # typecheck + tests + forge deploy
   # If the deploy reports a pending major-version approval (scope change):
   # npm run deploy:approve
   forge install --product confluence --site <site>.atlassian.net
   forge install --product jira --site <site>.atlassian.net
   ```
   Optional Forge app variables (use `forge variables set --encrypt KEY value`):
   - `DRIFT_AGENT_ACCOUNT_ID` — Jira account id of the Drift Rovo agent, for assignable-agent briefs.
   - `DRIFT_BRIDGE_SECRET` — shared HMAC secret for the companion Bitbucket `decision-bridge` webtrigger.
   - `DRIFT_BRIDGE_URL` — webtrigger URL used by `npm run bridge:sync` (local env var, not a Forge variable).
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
npm run check      # typecheck + eslint + vitest
npm run format:check # prettier formatting check
npm run lint:manifest # forge lint (allows only a pending major-version approval)
forge tunnel       # live-reload against your dev site
forge logs -n 50   # structured JSON logs (grep for "event":"index.page" etc.)
```

## License

MIT
