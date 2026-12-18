# Drift Pipeline Regression Report (Offline)

> **Note:** Offline mode tests deterministic HTML-to-text conversion, verbatim quote grounding (`vetDecisions`), BM25 top-20 candidate retrieval (`selectCandidates`), and finding vetting (`vetFindings`) using simulated outputs. It does **not** measure live LLM extraction/judgement precision or recall — run `npm run eval -- --live` with `DRIFT_EVAL_URL` for real model metrics.

- **Mode:** offline pipeline test (deterministic vetting + BM25 retrieval)
- **Dataset:** 15 pages (21 expected decisions), 25 issues (10 controls)

## Pipeline Pass Summary

| Pipeline Stage | Passed | Unexpected FP | Missed FN | Rejected Decoys/Controls | Pass rate (simulated) |
|---|---|---|---|---|---|
| Extraction grounding & vetting | 21/21 | 0 | 0 | 30 | 100% / 100% |
| Issue BM25 retrieval & vetting | 15/15 | 0 | 0 | 10 | 100% / 100% |

## Golden Pages

| Page | Category | Expected | Kept | Rejected | Status |
|---|---|---|---|---|---|
| page-01 | adr | 3 | 3 | 2 | PASS |
| page-02 | adr | 2 | 2 | 2 | PASS |
| page-03 | security | 3 | 3 | 2 | PASS |
| page-04 | api-guide | 4 | 4 | 2 | PASS |
| page-05 | guide | 2 | 2 | 2 | PASS |
| page-06 | noise | 0 | 0 | 2 | PASS |
| page-07 | adr | 1 | 1 | 2 | PASS |
| page-08 | runbook | 1 | 1 | 2 | PASS |
| page-09 | adr | 1 | 1 | 2 | PASS |
| page-10 | table | 2 | 2 | 2 | PASS |
| page-11 | superseded | 0 | 0 | 2 | PASS |
| page-12 | proposal | 0 | 0 | 2 | PASS |
| page-13 | runbook | 1 | 1 | 2 | PASS |
| page-14 | adr | 1 | 1 | 2 | PASS |
| page-15 | noise | 0 | 0 | 2 | PASS |

## Golden Issues

| Issue | Category | Expected | Target Decision | Output | Status |
|---|---|---|---|---|---|
| issue-01 | direct-contradiction | conflict | dec-billing-events | dec-billing-events | PASS |
| issue-02 | direct-contradiction | conflict | dec-pg-sor | dec-pg-sor | PASS |
| issue-03 | direct-contradiction | conflict | dec-token-ttl | dec-token-ttl | PASS |
| issue-04 | direct-contradiction | conflict | dec-no-public-graphql | dec-no-public-graphql | PASS |
| issue-05 | direct-contradiction | conflict | dec-pii-logs | dec-pii-logs | PASS |
| issue-06 | direct-contradiction | conflict | dec-minor-units | dec-minor-units | PASS |
| issue-07 | direct-contradiction | conflict | dec-cursor-pagination | dec-cursor-pagination | PASS |
| issue-08 | direct-contradiction | conflict | dec-no-redux | dec-no-redux | PASS |
| issue-09 | direct-contradiction | conflict | dec-eu-residency | dec-eu-residency | PASS |
| issue-10 | direct-contradiction | conflict | dec-redis-ephemeral | dec-redis-ephemeral | PASS |
| issue-11 | direct-contradiction | conflict | dec-webhook-async-hmac | dec-webhook-async-hmac | PASS |
| issue-12 | direct-contradiction | conflict | dec-kafka-avro | dec-kafka-avro | PASS |
| issue-13 | direct-contradiction | conflict | dec-analytics-replica | dec-analytics-replica | PASS |
| issue-14 | direct-contradiction | conflict | dec-no-apikeys | dec-no-apikeys | PASS |
| issue-15 | direct-contradiction | conflict | dec-checkout-no-trackers | dec-checkout-no-trackers | PASS |
| issue-16 | control-compliant | none | — | none | PASS |
| issue-17 | control-unrelated | none | — | none | PASS |
| issue-18 | near-miss-allowed | none | — | none | PASS |
| issue-19 | near-miss-compliant | none | — | none | PASS |
| issue-20 | near-miss-compliant | none | — | none | PASS |
| issue-21 | control-compliant | none | — | none | PASS |
| issue-22 | near-miss-compliant | none | — | none | PASS |
| issue-23 | near-miss-compliant | none | — | none | PASS |
| issue-24 | control-compliant | none | — | none | PASS |
| issue-25 | control-unrelated | none | — | none | PASS |
