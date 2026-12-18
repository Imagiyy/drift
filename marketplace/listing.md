# Atlassian Marketplace Listing Draft — Drift

## App Identity
- **App Name:** Drift
- **Tagline:** Turn Confluence decisions into cited guardrails across Jira, Bitbucket, Rovo, and MCP coding agents.
- **Categories:** AI & Rovo, Blueprints & Documentation, Code Review & Quality, Project Management
- **Hosting / Residency:** **Runs on Atlassian** (Atlassian Forge Node.js 22 runtime, Forge SQL, Atlassian-hosted Claude models via `@forge/llm`, zero external egress).
- **Pricing:** Free

## Summary (Marketplace Card)
Drift extracts documented architectural and team decisions from Confluence into grounded records with verbatim quotes, and automatically flags Jira tickets, Bitbucket pull requests, and AI coding-agent diffs before contradictions ship.

## Key Highlights
1. **Verbatim-Quote Grounded Decisions:** Every extracted rule retains an exact `source_quote` verified to exist on the Confluence page; ungrounded quotes and unknown decision IDs are dropped automatically (AI-generated summaries and explanations are clearly advisory).
2. **Proactive Jira, Bitbucket & Coding Agent Guardrails:** Comments and panels flag conflicts with cited quotes and confidence scores across Jira (`jira:issuePanel`), Bitbucket PRs via the companion app (`bitbucket:mergeCheck`), Rovo Chat, and Claude Code / Cursor via `rovo:mcp`.
3. **Teamwork Graph Ownership, Why-Chain & Stale-Doc Detection:** Traces issues back to Confluence design pages, decisions, owners, and teams (`explain-why`), shows per-page status on a Confluence byline (`confluence:contentBylineItem`), and creates deduplicated owner follow-up tasks when completed Jira work diverges.

## Full Description
Teams write architectural decisions in Confluence—*"Billing must never call Ledger directly"*, *"PostgreSQL is our system of record"*, *"Access tokens expire after 15 minutes"*—and six months later a new Jira ticket, pull request, or AI coding assistant proposes the exact opposite.

**Drift** closes the context gap inside Atlassian Cloud without sending any customer data outside Atlassian:
- **Index Decisions Automatically:** Confluence page saves enqueue background extraction with Haiku, verify verbatim quotes, deduplicate across heading chunks, and mark superseded rules.
- **Catch Conflicts Early:** Jira ticket creations/edits trigger Sonnet checks against top BM25-ranked decisions. Conflicts appear in structured Jira comments and an interactive Jira issue panel with **Dismiss / Resolve** trust-loop learning. (An optional Bitbucket Cloud companion app checks PR diffs against destination-branch ADRs and optional synced snapshots via `bitbucket:mergeCheck`.)
- **Assignable Rovo Agent & Coding Agent MCP:** Mention `@Drift`, ask "why" in Rovo Chat, assign a Jira work item to Drift for a cited context brief, or connect Claude Code / Cursor to `rovo:mcp` (`get-context`, `find-decisions`, `check-change`).
- **Stale-Doc Lifecycle:** Completed conflicting Jira work flags Confluence decisions as *possibly stale*, notifies the page owner via Jira Task, updates the Confluence page byline, and clears when the decision text is updated or explicitly marked reviewed.

## Support & Compliance Links
- **Source Repository:** <https://github.com/Imagiyy/drift>
- **Privacy Policy:** `marketplace/privacy-policy.md`
- **Security Overview & Self-Assessment:** `docs/SECURITY.md` & `marketplace/security-self-assessment.md`
- **Support Contact:** Open an issue at <https://github.com/Imagiyy/drift/issues>

