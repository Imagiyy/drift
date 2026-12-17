# Changelog

All notable changes to **Drift** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Phase 1–2 (Core Engine & Hardening):** Offline evaluation harness (`eval/run.ts`), expanded golden set (15 pages, 25 issues), heading-aware page chunking (`src/lib/chunk.ts`), automatic supersession (`src/services/supersession.ts`), settings & audit repositories (`v004`, `v005`, `v007`, `v008`), atomic claim-first idempotency, and `source_quote`-keyed deterministic decision IDs.
- **Phase 3 (Jira Experience & Assignable Agent):** UI Kit Jira issue panel (`jira:issuePanel`) with Dismiss/Resolve and auto-polling Re-check, `panel-only` comment mode, Done-transition decision-update prompt, assignable Rovo agent (`avi:jira:assigned:issue` -> `context-brief` + brief comment), and Rovo prompt v2.
- **Phase 4 (Bitbucket PRs & Coding Agents):** Spike S2 Bitbucket isolation (`bitbucket/` companion app + Option D in-repo ADRs + static HMAC `decision-bridge`), unified diff reducer (`src/lib/diff.ts`), PR check workflow with Jira key linking and `bitbucket:mergeCheck`, read-only `get-context` MCP tool, `docs/CODING_AGENTS.md`, `demo-repo/`, and Bitbucket PR seeder.
- **Phase 5 (Context Graph & Stale-Doc Detection):** Spike S5 Teamwork Graph (`asUser().requestTeamworkGraph`), link TTL cache (`v006`, `v010`), REST user profile fallback, traceability why-chain (`explain-why`), stale-doc detection on merged PRs / Done issues with deduplicated owner Jira tasks, daily maintenance scheduler, Confluence page byline UI (`confluence:contentBylineItem`), and automatic staleness clearing on page re-index.
- **Phase 6 (Product Surface & Onboarding):** Confluence global decision registry dashboard (`confluence:globalPage`) with KPI tiles, search/filter `DynamicTable`, and first-run space-picker onboarding; Jira admin settings UI (`jira:adminPage`, `ADMINISTER` permission check).
- **Phase 7 (Quality, Security, Cost & Observability):** Stateful integration & 200/100 load sanity tests (`test/integration/`), `asUser()` space visibility enforcement across Rovo/MCP actions and `index-space`, stateless warm-container cleanup, `docs/SECURITY.md` (FSRT + OpenGrep + npm audit), `docs/COST.md`, health breakdown in `drift-status`, and `.husky/pre-commit`.
- **Phase 8 (Marketplace, Docs & Release Tooling):** `LICENSE`, `CONTRIBUTING.md`, GitHub templates, `marketplace/` listing/privacy/security drafts, `docs/ARCHITECTURE.md`, `docs/DEMO.md`, `docs/DEVPOST.md`, self-hosted ADRs (`docs/adr/`), `scripts/seed/reset.mjs`, and `scripts/release.mjs`.

## [0.1.0] - 2026-12-16

### Added
- Initial Atlassian Forge app with Confluence decision indexing (`claude-haiku-5-5`), verbatim quote grounding, Jira issue conflict checking (`claude-sonnet-5-5`), Forge SQL schema (`v001`–`v003`), Rovo agent, read-only MCP server (`rovo:mcp`), and Lumen Pay seed script.

