# ADR-003: Ground every extracted decision in a verbatim source quote

## Status
Accepted (2026-12-16).

## Context
Teams stop trusting governance tools the moment an assistant hallucinates a policy that nobody actually documented or repeatedly changes decision IDs across page edits.

## Decision
Every extracted decision must include a verbatim `source_quote` verified by `quoteAppearsIn()` against the Confluence/repository plain text, and deterministic decision IDs must hash `pageId + normalised source_quote` (with statement fallback). Unverified quotes and unknown `decision_id` findings are rejected and dropped, never repaired.

## Consequences
Human reviewers can verify every flagged rule directly against its highlighted sentence on the source Confluence page, and dismissals, findings, and supersession states survive unrelated edits to the page.

