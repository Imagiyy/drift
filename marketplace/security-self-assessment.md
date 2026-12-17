# Atlassian Marketplace Security Self-Assessment — Drift

This summary captures security controls verified against the codebase in [`docs/SECURITY.md`](../docs/SECURITY.md).

| Control Domain | Status | Evidence in Drift |
|---|---|---|
| **Runtime & Egress** | Verified (`Runs on Atlassian`) | `nodejs22.x` Forge runtime; zero `permissions.external` entries; zero `remotes`; static `webtrigger` (`response.type: static`); `forge eligibility -e development` passed (`2.2.0`). |
| **Authentication & Object-Level AuthZ** | Verified | Panel/byline/dashboard resolvers & Rovo/MCP actions check Confluence space/page and Jira issue access with `api.asUser()`. `settings` resolver verifies Jira `ADMINISTER` via `/rest/api/3/mypermissions`. |
| **Webtrigger Security** | Verified | `decision-bridge` webtrigger enforces fail-closed HMAC-SHA256 (`crypto.timingSafeEqual`) + 300 s timestamp anti-replay window (`src/lib/hmac.ts`, `src/handlers/webtriggers/decisionBridge.ts`). |
| **SQL Injection Prevention** | Verified | All Forge SQL queries in `src/db/repo/*` use `sql.prepare(...).bindParams(...)` parameter binding; numeric `LIMIT` bounds are integer-clamped. |
| **Prompt Injection & Output Grounding** | Verified | Untrusted text wrapped in `<untrusted_*>` tags in user messages (never system prompts); Zod validation (`src/llm/schemas.ts`), `quoteAppearsIn()` verbatim check, and unknown ID rejection. |
| **Static Analysis & Audit** | Executed | `FSRT v0.1.1`: 0 findings; `OpenGrep 1.16.2` Forge rules: 15 leads triaged (all 5 ERROR hits on queue consumers correlated and confirmed non-webtrigger; warm-container caches removed); `npm audit --omit=dev`: 0 critical/moderate/low, 1 transitive frontend dependency chain in `@forge/react`/`prosemirror-view` not exposed in backend runtime. |
| **Warm-Container Tenant Isolation** | Hardened | Removed module-level user/space cache maps in `src/atlassian/confluence.ts` and `src/atlassian/users.ts`; storage strictly isolated per installation. |
| **Secrets & Logging Hygiene** | Verified | No secrets or tokens in source or logs; optional `DRIFT_BRIDGE_SECRET` loaded from encrypted Forge environment variable (`forge variables set --encrypt`). |

