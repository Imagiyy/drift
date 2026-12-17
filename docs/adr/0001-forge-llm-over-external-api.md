# ADR-001: Use Atlassian-hosted Forge LLMs over external model APIs

## Status
Accepted (2026-12-16).

## Context
Drift inspects Confluence pages, Jira tickets, and Bitbucket PR diffs that contain internal architectural specs and source code. Sending customer text to third-party endpoints triggers `permissions.external` egress, enterprise security reviews, and loss of **Runs on Atlassian** eligibility.

## Decision
All LLM inference must run exclusively through Atlassian-hosted Claude models via `@forge/llm` (`llm:` manifest module). Drift must not declare `permissions.external.fetch` or call external LLM APIs, and must omit `temperature` and `top_p` parameters together on Claude 4.x/5.x calls.

## Consequences
Customer content never leaves Atlassian's trust boundary, preserving **Runs on Atlassian** eligibility while requiring model tiering (`claude-haiku-5-5` for extraction, `claude-sonnet-5-5` for judgement) and hash skipping to stay within the Forge LLM usage quota.

