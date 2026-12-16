# Drift Evaluation Harness

Measures decision-extraction and consistency-checking quality against the golden dataset in `eval/golden/`.

## Targets (Phase 2)
- Precision >= 0.90
- Recall >= 0.80

## Datasets
- `eval/golden/pages.json`: 15 Confluence pages (ADRs, runbooks, API guides, tables, superseded/proposed examples, and noise pages) with expected decision quotes and statements.
- `eval/golden/issues.json`: 25 Jira issues (15 conflicts/risks across decision categories + 10 controls/near-misses).

## Usage

### Offline deterministic pipeline check (CI / local)
Runs the pure extraction/checking pipeline (`storageToText`, `quoteAppearsIn`, `vetDecisions`, `selectCandidates`, `vetFindings`) against golden fixtures and writes `eval/reports/latest.md`:
```bash
npm run eval
```

### Live evaluation against a deployed / tunneled Forge app
Set `DRIFT_EVAL_URL` to a tunneled/deployed check endpoint (or run against the seeded site) to evaluate end-to-end LLM precision and recall:
```bash
DRIFT_EVAL_URL=https://... npm run eval -- --live
```

## Adding Cases
1. Add a page to `eval/golden/pages.json` with a realistic `storage` HTML body and `expectedDecisions` (each with a verbatim `source_quote`).
2. Add an issue to `eval/golden/issues.json` with `expectedVerdict` (`conflict` | `risk` | `none`) and `expectedPageId` (or `null` for controls).
3. Run `npm run eval` and review `eval/reports/latest.md`.

