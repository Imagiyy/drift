# Atlassian Marketplace Security Self-Assessment — Drift

This summary captures security controls verified against the codebase in [`docs/SECURITY.md`](../docs/SECURITY.md).

| Control Domain | Status | Evidence in Drift |
|---|---|---|
| **Runtime & Egress** | Verified (`Runs on Atlassian`) | `nodejs22.x` Forge runtime; zero `permissions.external` entries; zero `remotes`; no inbound webtrigger in site `manifest.yml` (static `decision-bridge` isolated to `bitbucket/` companion app); `forge eligibility -e development` passed (`2.2.0`). |
| **Authentication & Object-Level AuthZ** | Verified | Fail-closed Confluence space + page-level `asUser()` checks (`src/services/visibility.ts`) across resolvers and Rovo/MCP tools; `dismiss-finding` enforces `asUser()` on Jira/Bitbucket PR targets; `settings` resolver enforces Jira `ADMINISTER`. |
| **Webtrigger Security** | Verified | `decision-bridge` webtrigger (isolated to `bitbucket/` companion app) enforces fail-closed HMAC-SHA256 (`crypto.timingSafeEqual`), 300 s timestamp window, and SQL signature replay protection (`claimAudit`). |
| **SQL Injection Prevention** | Verified | All Forge SQL queries in `src/db/repo/*` use `sql.prepare(...).bindParams(...)` parameter binding; numeric `LIMIT` bounds are integer-clamped. |
| **Prompt Injection & Output Grounding** | Verified | Untrusted text wrapped in tags in user messages (never system prompts); Zod validation (`src/llm/schemas.ts`), `quoteAppearsIn()` verbatim check, and unknown ID rejection. |
| **Static Analysis & Audit** | Executed | `FSRT v0.1.1`: 0 findings; `OpenGrep 1.16.2` leads triaged; `npm audit --omit=dev`: 0 critical/moderate/low, transitive `prosemirror-view` advisory in `@forge/react` UI Kit not exposed in backend runtime. |
| **Warm-Container Tenant Isolation** | Hardened | Zero module-level settings/user/space caches (`src/services/settings.ts`, `src/atlassian/*`); `ensureSchema()` readiness keyed strictly by `installationId` (`src/db/schema.ts`); PR ADRs read strictly from `destinationBranch`. |
| **Secrets & Logging Hygiene** | Verified | No secrets or tokens in source or logs; optional `DRIFT_BRIDGE_SECRET` loaded from encrypted Forge environment variable (`forge variables set --encrypt`). |

