# Drift Evaluation Methodology and Results

## Golden Dataset
- **Pages ([`eval/golden/pages.json`](../eval/golden/pages.json)):** 15 Confluence storage-format pages covering ADRs, security standards, API guides, frontend conventions, runbooks, Markdown/HTML tables, superseded/proposed drafts, and pure noise pages (21 expected decisions total).
- **Issues ([`eval/golden/issues.json`](../eval/golden/issues.json)):** 25 Jira issues — 15 direct conflicts across the decision categories and 10 controls (40%), including 5 near-misses that explicitly comply with exceptions or recommended alternatives (e.g., JSONB in PostgreSQL, GraphQL in internal BFF, Redis ephemeral OAuth state, expand-and-contract migrations, `redact()` logging).

## Harness Status
- **Offline pipeline regression test (`npm run eval`):** Tests HTML-to-text conversion, verbatim quote grounding (`vetDecisions`), BM25 top-20 candidate retrieval (`selectCandidates`), and finding vetting (`vetFindings`) using simulated model outputs and writes [`eval/reports/latest.md`](../eval/reports/latest.md). This verifies deterministic pipeline gating only — it does **not** measure real LLM precision or recall.
- **Live LLM evaluation (not built yet):** `eval/run.ts --live` is a client stub awaiting a dev `webtrigger` endpoint in `manifest.yml` (`DRIFT_EVAL_URL`). Live LLM precision/recall has not yet been measured via automated harness.

## Latest Offline Pipeline Baseline
- **Extraction grounding & vetting gate:** `21/21` expected decisions kept, `30/30` adversarial hallucinated/low-confidence decoys rejected.
- **Issue BM25 retrieval & vetting gate:** `15/15` target decisions ranked in top-20 candidates, `10/10` controls/near-misses unflagged.
