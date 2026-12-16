# Drift Evaluation Methodology and Results

## Golden Dataset
- **Pages ([`eval/golden/pages.json`](../eval/golden/pages.json)):** 15 Confluence storage-format pages covering ADRs, security standards, API guides, frontend conventions, runbooks, Markdown/HTML tables, superseded/proposed drafts, and pure noise pages (21 expected decisions total).
- **Issues ([`eval/golden/issues.json`](../eval/golden/issues.json)):** 25 Jira issues — 15 direct conflicts across the decision categories and 10 controls (40%), including 5 near-misses that explicitly comply with exceptions or recommended alternatives (e.g., JSONB in PostgreSQL, GraphQL in internal BFF, Redis ephemeral OAuth state, expand-and-contract migrations, `redact()` logging).

## Harness
- [`eval/run.ts`](../eval/run.ts) (`npm run eval`) runs offline pipeline verification (HTML-to-text conversion, verbatim quote verification, decision vetting, BM25 top-20 candidate retrieval, and finding vetting) and writes [`eval/reports/latest.md`](../eval/reports/latest.md).
- Passing `--live` with `DRIFT_EVAL_URL` evaluates end-to-end LLM extraction/judgement against a tunneled or deployed Forge instance.

## Latest Offline Baseline
- **Extraction vetting:** Precision `1.000`, Recall `1.000` (21/21 expected decisions kept, 30/30 adversarial hallucinated/low-confidence decoys rejected)
- **Issue retrieval & vetting:** Precision `1.000`, Recall `1.000` (15/15 target decisions ranked in top-20 candidates, 10/10 controls unflagged)

