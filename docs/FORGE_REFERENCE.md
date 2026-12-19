# Forge reference (verified 2026-12-16)

These facts were checked against developer.atlassian.com on 2026-12-16, so agents can use them **without guessing**. Items marked **UNVERIFIED** must be confirmed in the docs (or by a Phase 1 spike) before you build on them. If the docs have changed, update this file in your PR.

Sources: Forge manifest reference (rovo-agent, rovo-action, rovo-mcp, llm, sql, trigger, consumer), the product event references (Jira, Confluence, Bitbucket), the Forge LLM API pages, the async events API, and platform limits.

---

## Installed SDK versions (from package-lock)
`@forge/api` 8.x · `@forge/sql` 4.x · `@forge/llm` 1.x · `@forge/events` 3.x · `zod` · Forge CLI 16.x · runtime `nodejs22.x`

## Rovo agent: `rovo:agent`
Fields: `key` (required, `^[a-zA-Z0-9_-]+$`), `name` (required, **max 30 chars**), `description`, `icon`, `prompt` (required; inline or `resource:<key>;<path>`), `conversationStarters` (string[]), `actions` (action keys), `skills` (Preview), `followUpPrompt`.
- Agents invoked from **Automation** can only run `actionVerb: GET` actions.
- **Assignable agents** (assigning a Jira work item to an agent): **UNVERIFIED** module/config. This is spike S4.

## Rovo action: `action`
Fields: `key`, `name`, `function` (or `endpoint` for Forge Remote), `actionVerb` ∈ `GET | CREATE | UPDATE | DELETE | TRIGGER`, `description` (the agent uses it to decide when to call), `inputs`.
Each input: `title` (string), `type` ∈ `string | integer | number | boolean`, `required` (boolean), `description`.
- Max 5 MB of data per action.
- Handler: `export async function handler(payload, context)`. The inputs are top-level keys on `payload`. In Jira/Confluence contexts `payload.context` may hold `cloudId`, `moduleKey`, and `jira {issueKey, projectKey}` / `confluence {contentId, spaceKey}`.
- The user's `accountId` lives in the context: the exact location is **UNVERIFIED** (spike S7). The code reads `context.principal.accountId ?? context.accountId`.
- Return a string or JSON; the agent turns it into prose.
- Never trust inputs for authorization.

## MCP: `rovo:mcp` (Preview)
```yaml
rovo:mcp:
  - key: drift-mcp
    name: Drift          # max 30 chars
    tools:               # action keys, at most 50, each key < 64 chars
      - find-decisions
```
- One `rovo:mcp` module per app. It exposes the actions as tools on Atlassian's MCP infrastructure; there is no separate server.
- Endpoint: `https://mcp.atlassian.com/forge/<appId>` (`<appId>` = the UUID after `ari:cloud:ecosystem::app/` in `manifest.yml`).
- **A site admin must enable it** per site: Atlassian Administration → Apps → Sites → (site) → Connected apps → app → enable tools. It's off by default.
- Claude Code: `claude mcp add --transport http drift https://mcp.atlassian.com/forge/<appId>` then `/mcp` to authenticate (OAuth 2.1). The user's own permissions apply.
- From **2027-01-05** apps with `rovo:mcp` must also define `app.rovo` metadata (check the docs if you deploy after that date).

## LLM: `llm` module + `@forge/llm`
```yaml
llm:
  - key: drift-llm
    model: [claude]      # only "claude" is supported; one llm module per app
```
- Adding the module (or a new model family) is a **major version** change, so admins must re-approve.
```ts
import { chat } from '@forge/llm';
const res = await chat({ model: 'claude-haiku-5-5', max_completion_tokens: 2000,
  messages: [{ role: 'system', content: '...' }, { role: 'user', content: '...' }] });
const content = res.choices[0]?.message.content;   // string | content parts
res.usage;                                          // { input_tokens, output_tokens, total_tokens }
```
- Also available: `stream(prompt)` and `list()` (live model status), plus tools via `tools` / `tool_choice` (OpenAI-style function schema).
- **Do not send `temperature` and `top_p` together. Omit both** for `claude-opus-4-7`, `-4-8`, `-5`, `-5-5`, `claude-sonnet-5`, `-5-5`, `claude-haiku-5-5`.
- Active models: `claude-haiku-4-5-20251001`, `claude-haiku-5-5`, `claude-sonnet-4-6`, `claude-sonnet-5`, `claude-sonnet-5-5`, `claude-opus-4-6`, `-4-7`, `-4-8`, `-5`, `-5-5`. Text only.
- Limits: 100 requests/min per app per site; 500k tokens/min per site per model; **$1.00/hour usage quota for apps that aren't paid Marketplace apps**; 5 min inference per request (needs an async consumer with a long timeout). Haiku context is 200k in / 64k out; Sonnet/Opus 1M / 128k.
- Errors: 429 with `RATE_LIMIT_EXCEEDED`, `FORGE_LLMS_TOKEN_LIMIT_EXCEEDED`, `FORGE_LLMS_USAGE_QUOTA_EXCEEDED`. Usage is billed to the developer.

## Forge SQL: `sql` module + `@forge/sql`
```yaml
sql:
  - key: drift-db
    engine: mysql        # only mysql
```
```ts
import { sql, migrationRunner, type UpdateQueryResponse } from '@forge/sql';
const r = await sql.prepare<Row>('SELECT * FROM t WHERE id = ?').bindParams(id).execute();   // r.rows: Row[]
const u = await sql.prepare<UpdateQueryResponse>('UPDATE …').bindParams(…).execute();         // u.rows.affectedRows
await sql.executeRaw<Row>('SELECT COUNT(*) AS n FROM t');
await migrationRunner.enqueue('v001_x', DDL).enqueue('v002_y', DDL).run();                    // returns applied names
// The SDK tracks applied migrations in a table named `__migrations` (verified in
// node_modules/@forge/sql/out/migration.js); Drift's ensureSchema probes it with a SELECT
// to skip DDL on already-migrated cold containers.
```
- Limits per installation: 1 GiB in production (256 MiB staging, 128 MiB dev); 200 tables; 150 DML requests/sec; 25 DDL/min; row ≤ 6 MiB; request ≤ 1 MiB; response ≤ 4 MiB; memory 16 MiB per query; timeouts SELECT 5 s, DML 10 s, DDL 20 s.
- **No foreign keys. One statement per query.** Dates come back as strings. Blocked statements raise `SQL_POLICY_VIOLATION`. Avoid bound `?` parameters in `LIMIT ?` clauses (Forge SQL's prepared-statement engine can throw `Unknown SQL execution error`); validate and clamp an integer literal `LIMIT ${safeLimit}` instead.
- Storage is per **installation**. **Confluence and Jira only share Forge SQL when `app.compatibility` is declared in `manifest.yml`** (verified and corrected in [Spike S1](spikes/S1.md)); separate single-product installs get isolated DBs and duplicate `rovo:agent` accounts. A Bitbucket workspace install is a separate installation (spike S2).

## Triggers
```yaml
trigger:
  - key: issue-trigger
    function: on-issue-event
    events: [avi:jira:created:issue, avi:jira:updated:issue]
    filter:
      ignoreSelf: true           # filter needs at least one of: appIsLicensed, ignoreSelf, expression
```
- Handler: `(event, context)`. Delivery can lag up to about 3 minutes. Events over 200 kB are not delivered.
- `filter.onError`: `IGNORE_AND_LOG` (default) | `IGNORE` | `RECEIVE_AND_LOG` | `RECEIVE`. `filter.ignoreSelf` works only on Jira events (not Confluence events).
- Lifecycle: `avi:forge:installed:app`; `avi:forge:upgraded:app` fires **only on major version upgrades**.

### Jira events (scope `read:jira-work`)
`avi:jira:created:issue`, `updated`, `deleted`, `assigned`, `viewed`, `mentioned` (pattern `avi:jira:<verb>:issue`).
Payload: `eventType`, `selfGenerated`, `issue`, `atlassianId?`, `associatedUsers?`, **`timestamp` as epoch ms**. `updated` adds `changelog.items[] {field, fieldId, from, to}`. Custom fields are included only when ≤ 25 KB.

### Confluence events (scope `read:confluence-content.summary`)
`avi:confluence:created:page`, `avi:confluence:updated:page` (plus deleted/trashed/etc.; check the docs).
Payload: `eventType`, `atlassianId?`, `eventCreatedDate` (ISO), `suppressNotifications`, `selfGenerated`, `updateTrigger` (updated events only), `content {id, type: 'page'|'blogpost', status, title, space {id, key, …}, history, version}`. Cascading deletes are not emitted.

### Bitbucket events (scope `read:pullrequest:bitbucket`)
`avi:bitbucket:created:pullrequest`, `updated` (a new commit sets `changes.sourceBranch`), `fulfilled` (merged; includes `mergeCommit.hash`), `rejected`. Also PR comment events and `avi:bitbucket:updated:pullrequest-reviewer-status`.
Payload: `eventType`, `timestamp` (ISO), `selfGenerated`, `actor`, `repository {uuid, slug}`, `project {uuid}`, `workspace {uuid, slug}`, `pullrequest {id, state, source {branch, commit{hash}}, destination, title{value}, author, createdOn, updatedOn}`.
- REST calls (diff, comments, reports) and the merge-check module: **UNVERIFIED**, spike S3.

## Async events (queues): `consumer` + `@forge/events`
```yaml
consumer:
  - key: index-consumer
    queue: drift-index
    function: index-page
function:
  - key: index-page
    handler: index.indexPageConsumer
    timeoutSeconds: 900          # max 900; default is about 55 s
```
```ts
import { Queue, InvocationError, InvocationErrorCode, type AsyncEvent } from '@forge/events';
const q = new Queue({ key: 'drift-index' });
await q.push({ body: { pageId }, delayInSeconds: 30, concurrency: { key: 'index', limit: 3 } });
await q.push([{ body: {…} }, { body: {…} }]);    // max 50 events / 200 KB per push
// consumer:
export async function indexPageConsumer(event: AsyncEvent<{ pageId: string }>) { event.body.pageId; }
// retry: RETURN (don't throw); always include retryData: {} to avoid Node 22 wrapper TypeError
return new InvocationError({ retryAfter: 120, retryReason: InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED, retryData: {} });
```
- `body` is **required** (`event.payload` doesn't exist in v2+). `delayInSeconds` ≤ 900. `retryAfter` ≤ 900; `retryData` ≤ 4 KB; at most 4 app-requested retries. Delivery is **at least once**.
- `InvocationErrorCode` includes `FUNCTION_RETRY_REQUEST` and `FUNCTION_UPSTREAM_RATE_LIMITED`. `event.retryContext?.retryCount` is set on retries.
- Non-consumer functions (triggers, actions, resolvers) have a short timeout, about 25 s.

## REST from Forge
```ts
import api, { route, assumeTrustedRoute } from '@forge/api';
await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${id}?body-format=storage`);
await api.asApp().requestJira(route`/rest/api/3/issue/${key}`);
await api.asUser().requestJira(…);           // act as the current user (permissions respected)
await api.asApp().requestBitbucket(route`/2.0/repositories/${ws}/${repo}/pullrequests/${id}/diff`);  // UNVERIFIED path (S3)
```
- Always use the `route` tagged template (it escapes parameters). `assumeTrustedRoute(path)` is only for Atlassian-issued `next` links.
- Scopes we use now: `read:confluence-content.summary`, `read:page:confluence`, `write:page:confluence`, `read:space:confluence`, `read:jira-work`, `write:jira-work`, `read:jira-user` (needed for `GET /rest/api/3/user?accountId=...` display names), `read:graph:user:atlassian`, `read:graph:team:atlassian`.

## UI Kit (Phases 3/5/6): to verify when building
- Frontend modules use `render: native` with a `resource` pointing at a `.tsx` entry; the backend uses `@forge/resolver` (`resolver.define('name', fn)`) and the frontend calls `invoke('name', payload)` from `@forge/bridge`. Components come from `@forge/react`. **Check the exact module props** (`jira:issuePanel`, `confluence:contentBylineItem`, `confluence:globalPage`, `jira:adminPage`) in the manifest reference before use.

## Teamwork Graph (Phase 5): verified live (`v4.1.0`)
- `api.asUser().requestTeamworkGraph(query, variables)` is exposed on **user context only** (`api.asApp()` does not expose it). Minimal scopes used: `read:graph:user:atlassian`, `read:graph:team:atlassian`.
- GraphQL operation names **must** follow `[company]_[operation]` (`company >= 3 chars`, `operation >= 4 chars`, max length 100), e.g. `query drift_userTeams($userId: ID!)`. Plain names like `UserTeamsQuery` fail with a GraphQL validation error.
- See `docs/spikes/S5.md` and `src/atlassian/teamworkGraph.ts`. Headless consumers fall back to REST + cached SQL links (`v006_links`, `v010_pages_team`).

## Useful CLI
`forge lint` · `npm run lint:manifest` (tolerates only a pending major-version approval) · `forge deploy -e development|staging|production` · `forge deploy --approve MAJOR_VERSION_RULE` · `forge install --product jira|confluence|bitbucket --site <site>` · `forge install list` · `forge tunnel` · `forge logs -e development -n 100` · `forge variables set [--encrypt] KEY value` · `forge eligibility` (Runs on Atlassian check) · `forge settings set usage-analytics false`
