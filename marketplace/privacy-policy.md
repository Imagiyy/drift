# Drift Privacy Policy

**Effective Date:** 2026-12-17  
**Maintainer:** Imagiyy (Open Source MIT — <https://github.com/Imagiyy/drift>)

## 1. Zero External Data Egress ("Runs on Atlassian")
Drift is built exclusively on the **Atlassian Forge** platform and qualifies for **Runs on Atlassian**:
- **No external APIs or remotes:** `manifest.yml` declares zero `permissions.external` egress domains and zero `remotes`.
- **Atlassian-hosted AI models:** All AI extraction and checking run inside Atlassian's `@forge/llm` gateway using Atlassian-hosted Claude models. Prompts and page/issue contents never leave Atlassian infrastructure.
- **Scoped installation storage:** Extracted decisions, findings, relationship caches, audit events, and settings reside strictly inside the installation's Forge SQL database (`drift-db`).

## 2. Data Drift Processes and Stores
- **Confluence:** Page IDs, titles, space keys, URLs, page owner `accountId`, and extracted decision summaries with verbatim quotes (`pages`, `decisions` tables). Full page HTML is processed transiently in memory during indexing and is not stored or logged.
- **Jira & Bitbucket:** Issue keys, PR target identifiers, verdicts, short explanations/suggestions, finding statuses, and contributor `accountId` on manual dismiss/resolve/settings actions (`findings`, `audit`, `issue_checks` tables). Full issue descriptions and raw diffs are not persisted or logged.
- **Logs:** Application telemetry logs only object identifiers, entity counts, elapsed timings, and error messages—never page bodies, issue descriptions, source code diffs, emails, or tokens.

## 3. Data Access & User Authorization
- User-facing resolvers (`jira:issuePanel`, `confluence:contentBylineItem`, `confluence:globalPage`, `jira:adminPage`) and Rovo/MCP tools enforce Jira (`asUser()`) and Confluence (`asUser()`) read permissions before surfacing issue- or space-scoped records.
- Settings modifications require Jira global `ADMINISTER` permission verified server-side.

## 4. Data Retention & Deletion
- Uninstalling Drift from an Atlassian site permanently removes its Forge installation storage under Atlassian Forge's lifecycle guarantees.
- Archiving, restoring, or moving a Confluence page triggers automatic index synchronization; deleted or trashed Confluence pages are purged from Drift storage during scheduled daily maintenance or upon explicit page re-index.

## 5. Contact
For privacy or data deletion questions, open an issue at <https://github.com/Imagiyy/drift/issues>.

