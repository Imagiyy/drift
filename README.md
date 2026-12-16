# Drift

**Drift catches work that contradicts your team's documented decisions before it ships.**

Teams write down decisions in Confluence ("Billing must never call Ledger directly", "access tokens expire after 15 minutes", "no GraphQL on the public API"). Months later a Jira ticket or a coding agent proposes the opposite and nobody notices until an incident. Drift reads the decisions, keeps them as structured records with citations, and checks new work against them:

- **In Jira:** when an issue is created or its description changes, Drift comments with any conflicts. Each one quotes the exact decision and links to its source page.
- **In Rovo:** the Drift agent answers "why do we do it this way?" and "does this plan conflict with anything?".
- **In your coding agent:** Claude Code, Cursor or any MCP client can call `check-change` with a diff *before* committing, and `find-decisions` before designing.

Drift is built on Atlassian Forge and uses Atlassian-hosted LLMs, so no data leaves Atlassian.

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
scripts/seed.mjs        Seeds a dev site with the "Lumen Pay" demo data
```

## Setup

1. **Dev site:** create a free Atlassian Cloud developer site at <https://go.atlassian.com/cloud-dev> with Jira and Confluence. Make sure Rovo is enabled (Admin → Apps/AI settings).
2. **API token:** create one at <https://id.atlassian.com/manage-profile/security/api-tokens>.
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
   ATLASSIAN_SITE=<site>.atlassian.net ATLASSIAN_EMAIL=<you> ATLASSIAN_API_TOKEN=<token> node scripts/seed.mjs pages
   ```
   In Rovo chat, pick the **Drift** agent and say "index the ENG space". Then seed the issues: `node scripts/seed.mjs issues`.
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
