# Drift Evaluation Harness

Measures decision-extraction and consistency-checking pipeline behavior against the golden dataset in `eval/golden/`.

## Targets (Phase 2)
- Precision >= 0.90
- Recall >= 0.80

## Datasets
- `eval/golden/pages.json`: 15 Confluence pages (ADRs, runbooks, API guides, tables, superseded/proposed examples, and noise pages) with expected decision quotes and statements.
- `eval/golden/issues.json`: 25 Jira issues (15 conflicts/risks across decision categories + 10 controls/near-misses).

## Usage

### Offline pipeline regression test (CI / local)
Runs the deterministic extraction/checking pipeline (`storageToText`, `quoteAppearsIn`, `vetDecisions`, `selectCandidates`, `vetFindings`) using simulated model outputs and writes `eval/reports/latest.md`:
```bash
npm run eval
```

### Live LLM evaluation (not wired yet)
`--live` is scaffolded in `eval/run.ts` (requires `DRIFT_EVAL_URL`), but no dev `webtrigger` module is defined in `manifest.yml` yet. Until that endpoint is added, run `npm run eval` for deterministic pipeline checks or test end-to-end against the seeded Confluence/Jira site.

## Adding Cases
1. Add a page to `eval/golden/pages.json` with a realistic `storage` HTML body and `expectedDecisions` (each with a verbatim `source_quote`).
2. Add an issue to `eval/golden/issues.json` with `expectedVerdict` (`conflict` | `risk` | `none`) and `expectedDecisionId` (or `null` for controls).
3. Run `npm run eval` and review `eval/reports/latest.md`.
