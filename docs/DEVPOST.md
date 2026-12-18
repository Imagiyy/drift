# Codegeist 2026 Submission Draft — Drift

## Project Name & One-Liner
**Drift** — Turn documented Confluence decisions into cited guardrails across Jira tickets, Bitbucket pull requests, Rovo agents, and AI coding assistants before contradictions ship.

## Inspiration / Problem
Engineering teams invest real effort writing ADRs, API guidelines, and security standards in Confluence. Within months, context scatters: new Jira stories propose banned databases, PRs bypass event buses, and AI coding assistants generate plausible-looking code that violates team constraints. Teams only discover the drift during late code reviews or production incidents.

## What It Does
- **Grounded Decision Registry:** Automatically extracts decisions from Confluence pages (`claude-haiku-5-5`), keeping only rules backed by a **verbatim `source_quote`** verified to exist on the page (`quoteAppearsIn`) with stable `source_quote`-hashed IDs.
- **Automated Jira Guardrails & Issue Panel:** Checks created/updated Jira issues (`claude-sonnet-5-5`), posts structured ADF comments with citations, surfaces findings in a native UI Kit `jira:issuePanel` with **Dismiss / Resolve** trust-loop learning, and offers quiet `panel-only` mode in `jira:adminPage`.
- **Assignable Rovo Agent & Why-Chain:** Rovo Chat answers *"why do we do it this way?"* (`explain-why` walking `Issue -> Confluence Page -> Decision -> Owner & Team`), prepares cited context briefs (`context-brief`), and triggers context briefs when assigned to the Drift app user (`avi:jira:assigned:issue`).
- **Coding-Agent MCP Server (`rovo:mcp`):** Exposes 7 read-only tools (`get-context`, `find-decisions`, `check-change`, `check-issue`, `context-brief`, `explain-why`, `drift-status`) so Claude Code and Cursor check decisions before writing code.
- **Bitbucket PR Reviews & Merge Gate (`bitbucket/`):** Reduces PR diffs (dropping lockfiles/binaries/generated files), checks diffs against **destination-branch** in-repo ADRs (Option D + optional static HMAC `decision-bridge` snapshots), cites referenced Jira keys in PR comments, enforces `bitbucket:mergeCheck`, and comments on merged PRs that diverge from repo ADRs.
- **Stale-Doc Detection & Confluence Byline:** When completed conflicting Jira issues (`Done`) diverge from a Confluence decision, Drift flags it `possibly_stale`, creates a deduplicated owner Jira task (routing to configured or discovered Jira projects), updates the Confluence byline (`confluence:contentBylineItem`), and clears staleness when the decision quote is updated or explicitly marked reviewed.

## How We Built It
Built natively on **Atlassian Forge** (`nodejs22.x`), Forge SQL (MySQL `v001`–`v012` append-only migrations), `@forge/events` async queues, `@forge/llm` (Claude Haiku 5.5 & Sonnet 5.5), `@forge/react` UI Kit, Teamwork Graph API (`asUser().requestTeamworkGraph`), and Vitest (28 test files, 135 tests, >90% service coverage).

## Challenges & Architectural Lessons
- **Forge Scope & Storage Isolation (Spike S2):** Forge forbids mixing Bitbucket workspace scopes with site scopes (`MANIFEST_INVALID_RULE`) and isolates SQL storage per installation. We separated the companion Bitbucket app cleanly in `bitbucket/` using destination-branch in-repo ADRs (Option D) plus an inbound replay-protected static webtrigger (`decision-bridge`), preserving **Runs on Atlassian** zero-egress compliance without cross-app spoofing.
- **Citation Grounding & Noise Control:** Combining XML untrusted-data tagging, strict Zod schemas, verbatim `source_quote` substring verification, fail-closed `asUser()` space+page authorization, content-hash skips, atomic SQL `claimFinding` / `claimAudit` keys, and dismissal-weighted BM25 ranking eliminates invented citations and duplicate bot comments (while AI prose explanations remain advisory).

## Bonus Tracks Claimed & Evidence
| Bonus Track | Evidence in Repository |
|---|---|
| **Rovo Agent** | `rovo:agent` (`drift-agent`) in `manifest.yml`, `prompts/agent.md`, 9 actions in `src/handlers/actions/*` |
| **Assignable Agent** | `avi:jira:assigned:issue` trigger in `src/handlers/triggers/jira.ts`, `brief` consumer & `context-brief` action |
| **MCP Server** | `rovo:mcp` (`drift-mcp`) in `manifest.yml`, `get-context` & 6 read-only tools, `docs/CODING_AGENTS.md` |
| **Teamwork Graph API** | `src/atlassian/teamworkGraph.ts`, `src/services/ownership.ts`, `src/services/whyChain.ts`, `v006_links` & `v010_pages_team`, `docs/spikes/S5.md` |
| **Marketplace / Runs on Atlassian** | Zero egress (`forge eligibility` passed on `3.0.0`), `marketplace/{listing,privacy-policy,security-self-assessment}.md`, `docs/SECURITY.md` |

## What's Next
- Expand online `--live` evaluation benchmark via Forge tunnel against multi-repo ADRs.
- Publish the Bitbucket companion listing alongside the site Marketplace listing and support Confluence multi-space policy templates.

