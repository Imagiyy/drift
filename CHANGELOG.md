# Changelog

All notable changes to **Drift** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-20

### Added
- **Phase 1–2 (Core Engine & Hardening):** Offline evaluation harness (`eval/run.ts`), expanded golden set (15 pages, 25 issues), heading-aware page chunking (`src/lib/chunk.ts`), automatic supersession (`src/services/supersession.ts`), settings & audit repositories (`v004`, `v005`, `v007`, `v008`), atomic claim-first idempotency, and `source_quote`-keyed deterministic decision IDs.
- **Phase 3 (Jira Experience & Assignable Agent):** UI Kit Jira issue panel (`jira:issuePanel`) with Dismiss/Resolve and auto-polling Re-check, `panel-only` comment mode, Done-transition decision-update prompt, assignable Rovo agent (`avi:jira:assigned:issue` -> `context-brief` + brief comment), and Rovo prompt v2.
- **Phase 4 (Bitbucket PRs & Coding Agents):** Spike S2 Bitbucket isolation (`bitbucket/` companion app + Option D in-repo ADRs + static HMAC `decision-bridge`), unified diff reducer (`src/lib/diff.ts`), PR check workflow with Jira key linking and `bitbucket:mergeCheck`, read-only `get-context` MCP tool, `docs/CODING_AGENTS.md`, `demo-repo/`, and Bitbucket PR seeder.
- **Phase 5 (Context Graph & Stale-Doc Detection):** Spike S5 Teamwork Graph (`asUser().requestTeamworkGraph`), link TTL cache (`v006`, `v010`), REST user profile fallback, traceability why-chain (`explain-why`), stale-doc detection on merged PRs / Done issues with deduplicated owner Jira tasks, daily maintenance scheduler, Confluence page byline UI (`confluence:contentBylineItem`), and automatic staleness clearing on page re-index.
- **Phase 6 (Product Surface & Onboarding):** Confluence global decision registry dashboard (`confluence:globalPage`) with KPI tiles, search/filter `DynamicTable`, and first-run space-picker onboarding; Jira admin settings UI (`jira:adminPage`, `ADMINISTER` permission check).
- **Phase 7 (Quality, Security, Cost & Observability):** Stateful integration & 200/100 load sanity tests (`test/integration/`), `asUser()` space visibility enforcement across Rovo/MCP actions and `index-space`, stateless warm-container cleanup, `docs/SECURITY.md` (FSRT + OpenGrep + npm audit), `docs/COST.md`, health breakdown in `drift-status`, and `.husky/pre-commit`.
- **Phase 8 (Marketplace, Docs & Release Tooling):** `LICENSE`, `CONTRIBUTING.md`, GitHub templates, `marketplace/` listing/privacy/security drafts, `docs/ARCHITECTURE.md`, `docs/DEMO.md`, `docs/DEVPOST.md`, self-hosted ADRs (`docs/adr/`), `scripts/seed/reset.mjs`, and `scripts/release.mjs`.

### Fixed
- Resolved `decision-removed` findings are now re-opened and re-reported when the same decision returns on a page.
- Out-of-range numeric HTML entities in Confluence storage no longer throw during text conversion.
- `deletePage` now removes cached link rows for the page.
- Dashboard owner lookups are capped and tolerant, and hidden watched-space keys are no longer returned to non-admins.
- Removed the unused `detail` input from the `drift-status` action.
- Reordered the `v006_links` migration entry into numeric order (migration content unchanged).
- Tightened the assignable-agent fallback to an exact `Drift` display name.
- Logged page titles are no longer written to structured logs.
- Fixed `deletePage` removing cached links via a post-delete subquery; it now deletes `decision` links using the decision ids collected before deletion.
- Fixed user-scoped BM25 ranking in `checkChange` and `generateIssueBrief` when more than 20 space-visible decisions exist (added `rankCandidates`).
- Neutralized `<new>` / `<existing>` XML boundary tags in `sanitizePromptText` and required decimal integer timestamps in `verifyHmacSignature`.
- Excluded `decision-removed` resolved findings from `evaluateStalenessForIssue`, enforced `watchedSpaces` in dashboard `indexSpacesForUser`, and sorted dashboard `openFindings` numerically.
- Hardened Markdown PR comments against `<!--` markers, unescaped link titles, and non-`http(s)` URLs; fixed `eval/run.ts` live matching to read `decision.decision`; aligned `explainWhy` empty-target guidance with the site app.
- Hardened `scripts/bridge/sync.mjs` (HTTPS/localhost check, 512 KB cap, JSON check), `scripts/seed/bitbucket.mjs` (safe JSON parse on non-JSON errors), and `scripts/seed/index.mjs` (`encodeURIComponent`).
- Added `app.compatibility` (`confluence.required: true`, `jira.required: false`) so Confluence and Jira share one installation ID, one Forge SQL database, and one `Drift` Rovo agent (correcting Spike S1 after live verification exposed split DBs and duplicate agents).
- Added `read:jira-user` scope so owner display names resolve instead of raw `accountId` UUIDs.
- Hardened `buildFindingsComment` / ADF links to require `http(s)://` URLs and guard empty text nodes.
- Fixed UI Kit live bugs: uncontrolled dashboard search/manual-space `Textfield`s (stops dropped keystrokes), compact `spaceKey` lozenge, clearing queued notices in issue panel and byline on refresh/poll completion, removing duplicate `Drift Settings` heading, defaulting `spaceToIndex` to first watched space (instead of first site space), and adding `Heading` `size` props.
- Logged safe truncated GraphQL error codes/messages on `twg.teams.graphql_error` for diagnosis.
- Renamed Teamwork Graph operation from `UserTeamsQuery` to `drift_userTeams` to satisfy Atlassian's `[company]_[operation]` operation-name requirement.

### Changed
- Added `scripts/forgeLint.mjs` and `npm run lint:manifest`; pre-commit and CI now fail on real lint errors/warnings and allow only a pending major-version approval.
- CI runs `format:check`, pins Node to `.nvmrc`, and lints the manifest (non-interactively when `FORGE_EMAIL` and `FORGE_API_TOKEN` secrets are configured).
- Added `scripts/bridge/sync.mjs` as a signed snapshot sender for the Bitbucket bridge.
- Added `vite` as a direct dev dependency; aligned `@types/react` with React 18 and `@types/node` with Node 22.
- Pinned transitive `prosemirror-view` to `1.44.4` via `overrides`; `npm audit --omit=dev` now reports 0 vulnerabilities.
- Live eval now matches the expected decision by id, statement, or quote instead of counting any finding.
- Docs: removed real tenant identifiers, corrected PR/assignable-agent claims, documented Forge env vars, and added `bitbucket/manifest.yml` to `.gitignore`.
- Release: deployed Drift `2.0.0` to Forge `production` (verified Runs on Atlassian eligible), staged 5 screenshots under `marketplace/screenshots/`, updated `docs/DEVPOST.md`, and tagged `v1.0.0`.

## [0.1.0] - 2026-12-16

### Added
- Initial Atlassian Forge app with Confluence decision indexing (`claude-haiku-5-5`), verbatim quote grounding, Jira issue conflict checking (`claude-sonnet-5-5`), Forge SQL schema (`v001`–`v003`), Rovo agent, read-only MCP server (`rovo:mcp`), and Lumen Pay seed script.

