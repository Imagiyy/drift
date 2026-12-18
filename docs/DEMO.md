# Drift 3-Minute Demo Script & Checklist

Target runtime: **≤ 3 minutes** at 1080p (`docs/PLAN.md` §5).

## Pre-Demo Reset Checklist

1. Ensure the latest app is deployed (`npm run deploy` — or `forge deploy -e development --approve MAJOR_VERSION_RULE`) and installed on Confluence + Jira.
2. Reset and seed clean demo content:
   ```bash
   node --env-file=.env scripts/seed/index.mjs reset
   # Optional Bitbucket demo repo + 3 PRs:
   node --env-file=.env scripts/seed/index.mjs bitbucket
   ```
3. Confirm Confluence `ENG` space has all 6 seeded Lumen Pay pages indexed (either wait ~60s after reset, click **Index selected spaces** on **Drift Decisions** global page, or ask Rovo **Drift**: `Index the ENG space`).
4. Confirm Claude Code MCP connection is authenticated (`/mcp` against `https://mcp.atlassian.com/forge/c2d3b99a-a815-4d31-b034-e3b7072953ad`).

---

## 3-Minute Narration & Shot Script

1. **0:00 — The Problem (15 s):**
   - *Voice:* "Teams document key architectural decisions in Confluence. Six months later, a Jira ticket, pull request, or AI coding agent proposes the exact opposite—and nobody catches it until production."
2. **0:15 — Confluence Decision Index & Byline (20 s):**
   - *Shot:* Open **ADR-004: Billing and Ledger** in Confluence (`ENG`). Hover/click the **Drift** byline item showing verified decisions with verbatim quotes and owner. Switch briefly to the **Drift Decisions** global dashboard showing KPIs and searchable table.
3. **0:35 — Jira Issue Check & Trust Loop (35 s):**
   - *Shot:* Open `PAY-1` (*"Billing: call Ledger REST API directly to post invoice entries"*). Show Drift's cited ADF comment quoting ADR-004 with source link and finding ID. Expand the **Drift** issue panel showing the **Conflict** badge, quote, and **Dismiss / Resolve** + **Re-check now** buttons.
4. **1:10 — Assignable Rovo Agent & Why-Chain (20 s):**
   - *Shot:* Show a Jira work item assigned to **Drift** posting a **Drift Context Brief** comment (relevant decisions, conflicts, owners, next steps), or ask Rovo Chat *"Why must Billing publish events instead of calling Ledger?"* (`explain-why`).
5. **1:30 — Coding Agent Guardrail via `rovo:mcp` (35 s):**
   - *Shot:* In Claude Code inside the project repo: prompt *"Add MongoDB for merchant onboarding docs."* Claude automatically calls Drift's `get-context` / `check-change` MCP tool, finds ADR-001 (*PostgreSQL is system of record*), and switches to a PostgreSQL `JSONB` migration instead.
6. **2:05 — Bitbucket PR Check & Merge Gate (20 s):**
   - *Shot:* Show Bitbucket PR with conflicting diff + Drift Markdown review comment quoting ADR-004 and blocked `Drift decision check` merge gate (`bitbucket:mergeCheck`).
7. **2:25 — Stale-Doc Detection & Confluence Update (20 s):**
   - *Shot:* Moving a conflicting Jira issue to **Done** flags the Confluence decision `possibly_stale`, creates one deduplicated Jira follow-up task assigned to the page owner (via Teamwork Graph / REST), and lights up **"possibly stale"** on the Confluence byline until the decision page is updated or marked reviewed via **Mark reviewed & re-index**.
8. **2:45 — Trust & Architecture Closing (15 s):**
   - *Shot:* Flash architecture slide / `forge eligibility`: *"Every claim cites a verbatim quote. Dismissed false alarms down-weight automatically. 100% Atlassian-hosted Claude on Forge — zero external egress."*

