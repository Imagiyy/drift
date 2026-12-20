# Codegeist 2026 Submission Draft — Drift

## Project Name & One-Liner
**Drift** — Turn documented Confluence decisions into cited guardrails across Jira tickets, Bitbucket pull requests, Rovo agents, and AI coding assistants before contradictions ship.

## Category
**Apps for Software Teams**

## Inspiration / Problem
Engineering teams invest real effort writing ADRs, API guidelines, and security standards in Confluence. Within months, context scatters: new Jira stories propose banned databases, PRs bypass event buses, and AI coding assistants generate plausible-looking code that violates team constraints. Teams only discover the drift during late code reviews or production incidents.

## What It Does
- **Grounded Decision Registry:** Automatically extracts decisions from Confluence pages (`claude-haiku-5-5`), keeping only rules backed by a **verbatim `source_quote`** verified to exist on the page (`quoteAppearsIn`) with stable `source_quote`-hashed IDs.
- **Automated Jira Guardrails & Issue Panel:** Checks created/updated Jira issues (`claude-sonnet-5-5`), posts structured ADF comments with citations, surfaces findings in a native UI Kit `jira:issuePanel` with **Dismiss / Resolve** trust-loop learning, and offers quiet `panel-only` mode in `jira:adminPage`.
- **Assignable Rovo Agent & Why-Chain:** Rovo Chat answers *"why do we do it this way?"* (`explain-why` walking `Issue -> Confluence Page -> Decision -> Owner & Team`), prepares cited context briefs (`context-brief`), and wires `avi:jira:assigned:issue` for assignable-agent context briefs.
- **Coding-Agent MCP Server (`rovo:mcp`):** Exposes 7 read-only tools (`get-context`, `find-decisions`, `check-change`, `check-issue`, `context-brief`, `explain-why`, `drift-status`) so Claude Code and Cursor check decisions before writing code.
- **Stale-Doc Detection & Confluence Byline:** When completed conflicting Jira issues (`Done`) diverge from a Confluence decision, Drift flags it `possibly_stale`, creates a deduplicated owner Jira task (routing to configured or discovered Jira projects), updates the Confluence byline (`confluence:contentBylineItem`), and clears staleness when the decision quote is updated or explicitly marked reviewed.
- **Optional Bitbucket Companion App (`bitbucket/`):** A separate workspace-scoped Forge app (isolated due to Forge's site/workspace scope rule; not bundled in the site install) reduces PR diffs, checks diffs against **destination-branch** in-repo ADRs (Option D + optional static HMAC `decision-bridge` snapshots), cites referenced Jira keys in PR comments, enforces `bitbucket:mergeCheck`, and flags repo ADRs on merged PRs.

## How We Built It (Technology Requirement Explanation)
Built natively on **Atlassian Forge** (`nodejs22.x`) integrating **Confluence**, **Jira**, **Rovo**, **Atlassian MCP (`rovo:mcp`)**, and **Teamwork Graph API** (`asUser().requestTeamworkGraph`, verified live with `drift_userTeams`), backed by Forge SQL (MySQL `v001`–`v012` append-only migrations), `@forge/events` async queues, `@forge/llm` (Atlassian-hosted Claude Haiku 5.5 & Sonnet 5.5), `@forge/react` UI Kit, and Vitest (28 test files, 136 tests, >90% service coverage). Zero external egress — verified **Runs on Atlassian** eligible (`production` `2.0.0` and `development` `4.1.0`).

## Challenges & Architectural Lessons
- **Cross-Product Shared SQL (`app.compatibility`, Spike S1):** Live testing showed separate single-product installs split Forge SQL and create duplicate `Drift` Rovo accounts. Declaring `app.compatibility` (`confluence.required: true`, `jira.required: false`) unified both products onto one installation ID, one Forge SQL database, and one `Drift` Rovo agent.
- **Forge Scope & Storage Isolation (Spike S2):** Forge forbids mixing Bitbucket workspace scopes with site scopes (`MANIFEST_INVALID_RULE`) and isolates SQL storage per installation. We separated the companion Bitbucket app cleanly in `bitbucket/` using destination-branch in-repo ADRs (Option D) plus an inbound replay-protected static webtrigger (`decision-bridge`), preserving **Runs on Atlassian** zero-egress compliance without cross-app spoofing.
- **Citation Grounding & Noise Control:** Combining XML untrusted-data tagging, strict Zod schemas, verbatim `source_quote` substring verification, fail-closed `asUser()` space+page authorization, content-hash skips, atomic SQL `claimFinding` / `claimAudit` keys, and dismissal-weighted BM25 ranking eliminates invented citations and duplicate bot comments (while AI prose explanations remain advisory).

## Submission Links (Fill Before Submitting)
- **Installation link (Sharing):** `<PASTE_FORGE_SHARING_INSTALL_LINK>`
- **Demo video (YouTube, Public, < 5 min):** `<PASTE_YOUTUBE_PUBLIC_URL>`
- **Source repository:** <https://github.com/Imagiyy/drift>
- **Marketplace listing / review ticket (only if claiming Marketplace bonus):** `<PASTE_MARKETPLACE_URL_OR_TICKET_OR_REMOVE>`

## Testing Instructions for Judges
1. Open the installation link above and install **Drift** on a Confluence + Jira Cloud site (Confluence is required; Jira shares the same installation and Forge SQL DB via `app.compatibility`).
2. Create or pick a Confluence space with ADR/decision pages (e.g., *"Billing must never call Ledger directly over HTTP or gRPC"*), then open **Apps → Drift Decisions** in Confluence and click **Index spaces** (or ask Rovo **Drift**: `Index the <SPACE> space`).
3. Create a Jira issue that contradicts a documented rule and wait ~15–60 seconds for the async queue consumer: Drift posts a cited ADF comment and populates the **Drift** issue panel with **Dismiss / Resolve** and **Re-check now**.
4. Open the **Drift** byline item on the indexed Confluence page to view active decisions, verbatim quotes, and Teamwork Graph owner/team info (`read:graph:user:atlassian`, `read:graph:team:atlassian`).
5. Open **Ask Rovo → Drift** and ask `Drift status` or *"Why must Billing use events?"* (`explain-why`).
6. *(Optional — MCP bonus):* Under **Atlassian Administration → Apps → Sites → (your site) → Connected apps → Drift**, enable MCP tools, then connect Claude Code:
   ```bash
   claude mcp add --transport http drift https://mcp.atlassian.com/forge/c2d3b99a-a815-4d31-b034-e3b7072953ad
   ```
   Run `/mcp` to authenticate via OAuth 2.1 and call `get-context`, `find-decisions`, `check-change`, or `drift-status`.
7. *(Optional — Drift Settings):* In **Jira → Settings → Apps → Drift Settings**, configure watched spaces, `panel-only` mode, confidence threshold, and model selection (requires Jira `ADMINISTER`).

## Bonus Prizes Claimed & Evidence
| Bonus Prize | Evidence in Repository |
|---|---|
| **Best Agents — Rovo / Assignable Agents** | `rovo:agent` (`drift-agent`) in `manifest.yml`, `prompts/agent.md`, 9 `action` modules in `src/handlers/actions/*`, plus `avi:jira:assigned:issue` trigger & `context-brief` action (demoed via Rovo Chat + single Drift assignee entry) |
| **Best App with Atlassian MCP** | `rovo:mcp` (`drift-mcp`) in `manifest.yml` exposing 7 read-only `GET` tools (`get-context`, `find-decisions`, `check-change`, `check-issue`, `context-brief`, `explain-why`, `drift-status`) + `app.rovo` metadata, setup guide in `docs/CODING_AGENTS.md` |
| **Best Apps with Teamwork Graph Integration** | `read:graph:user:atlassian` + `read:graph:team:atlassian`, `api.asUser().requestTeamworkGraph` (`drift_userTeams`) in `src/atlassian/teamworkGraph.ts`, `src/services/ownership.ts`, `src/services/whyChain.ts`, `v006_links` & `v010_pages_team`, live-verified in `docs/spikes/S5.md` and shown in the demo byline |
| **Best Marketplace Published App** | *Only claim if submitted before deadline — attach listing or review-ticket URL above.* Drafts ready in `marketplace/{listing,privacy-policy,security-self-assessment}.md`; **Runs on Atlassian** eligible (`forge eligibility -e production` passed on `2.0.0`). |

## What's Next
- Expand online `--live` evaluation benchmark via Forge tunnel against multi-repo ADRs.
- Register, deploy, and publish the optional Bitbucket companion app alongside the site Marketplace listing, and support Confluence multi-space policy templates.

