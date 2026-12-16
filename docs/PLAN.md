# 7-day plan (Codegeist 2026)

Rule: the demo story must work end to end by **day 4**. Days 5–7 are for polish and submission, not new features.

| Day | Goal | Done when |
|---|---|---|
| 1 | Dev site, `forge login/register/deploy/install` in Confluence + Jira. **Run the platform checks below.** | `forge logs` shows migrations applied; one page indexed |
| 2 | Indexing end to end: seed pages, index ENG space, tune the extraction prompt | 6 seed pages give about 15–20 clean decisions and the meeting-notes page gives 0 |
| 3 | Jira checking end to end: seed issues, tune the check prompt and thresholds | All 6 "conflict" issues get a comment; both control issues get nothing |
| 4 | Rovo agent + MCP from Claude Code | Agent answers "why do we use Postgres?"; Claude Code calls `check-change` on a diff that adds a Mongo client |
| 5 | Bonus: Teamwork Graph (page owner / team on findings), a small Jira issue panel showing findings (UI Kit), README screenshots | Owner shown on findings |
| 6 | Demo video (≤3 min), Marketplace listing draft, architecture diagram image | Video uploaded |
| 7 | Buffer, bug fixes, submission form | Submitted with half a day to spare |

## Day-1 platform checks (they decide the architecture, so do them first)

1. **Is Forge SQL shared across the Confluence and Jira installations on the same site?** If not, install the app only in Confluence, and handle Jira through Rovo actions and a Jira automation rule calling the agent, or install in Jira and index Confluence through cross-product REST calls.
2. **Can a Confluence-installed app call `requestJira` (and the reverse)?** It needs the app installed in both products.
3. **Is Rovo enabled on the dev site?** Without it there's no agent or MCP. Check Admin → Rovo.
4. **Does the `_links.base` field come back on v2 `GET /pages/{id}`?** If not, build page URLs from the site URL instead.
5. **What does the rovo action `context` look like?** Log `context` in `dismissFinding` to confirm where `accountId` lives.

## Demo script (3 minutes)

1. (0:00) The problem: one sentence, plus a screenshot of an incident caused by a forgotten decision.
2. (0:20) Confluence: show ADR-004, then ask the Drift agent "why can't billing call ledger directly?" It answers with the citation.
3. (0:50) Jira: create "Billing: call Ledger REST API directly". About 30 s later Drift's comment appears with the quote and link.
4. (1:30) Claude Code: ask it to "add MongoDB for onboarding docs". It calls Drift over MCP, gets the ADR-001 conflict, and proposes a JSONB column instead.
5. (2:15) Trust: dismiss a false alarm, show the grounded-quote check, and point out that it runs on Atlassian-hosted LLMs with no egress.
6. (2:40) Architecture slide and close.
