# ADR-002: Use in-memory BM25 ranking instead of an external vector database

## Status
Accepted (2026-12-16).

## Context
Checking a Jira ticket or PR diff against hundreds of architectural decisions requires candidate selection before sending context to Sonnet. Standing up an external vector store would violate zero-egress constraints and add operational latency.

## Decision
Retrieve candidate decisions using deterministic in-memory BM25 (`src/lib/rank.ts`) over active Forge SQL decision rows, down-weighting decisions by prior human dismissals (`dismissalCounts`), and pass the top 20 candidates to the LLM checker.

## Consequences
Retrieval is free, explainable, offline-testable, and zero-egress, trading semantic embedding search for concise statements, scopes, and tags stored per decision.

