# ADR-004: Isolate Bitbucket PR checking via Option D and static inbound bridge

## Status
Accepted (2026-12-17, Spike S2).

## Context
Atlassian Forge rejects combining Bitbucket workspace scopes with Confluence/Jira site scopes in a single `manifest.yml` (`MANIFEST_INVALID_RULE`). Additionally, outbound `fetch` calls or dynamic webtriggers would forfeit **Runs on Atlassian** eligibility.

## Decision
Keep the main Confluence/Jira/Rovo/MCP `manifest.yml` isolated on the site side with an optional static inbound HMAC-authenticated webtrigger (`decision-bridge`), and package Bitbucket PR triggers and `bitbucket:mergeCheck` in companion `bitbucket/` indexing in-repo ADRs (`docs/decisions/*.md`, `docs/adr/*.md`) via `read:repository:bitbucket` (Option D).

## Consequences
Both apps maintain `forge lint` compliance and **Runs on Atlassian** eligibility without external backend compute or outbound egress.

