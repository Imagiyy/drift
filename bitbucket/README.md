# Drift Bitbucket Companion App

Forge forbids mixing **Bitbucket workspace scopes** (`read:pullrequest:bitbucket`, `write:pullrequest:bitbucket`, `read:repository:bitbucket`) with **Jira/Confluence site scopes** (`MANIFEST_INVALID_RULE`). See [`docs/spikes/S2.md`](../docs/spikes/S2.md).

This directory isolates the Bitbucket Cloud companion app while reusing `../src/` modules directly:
- Indexes in-repo ADRs (`docs/decisions/*.md` / `docs/adr/*.md`) automatically via `read:repository:bitbucket` (Option D)
- Supports HMAC-signed inbound decision snapshots via static `decision-bridge` webtrigger (preserving **Runs on Atlassian**)
- Runs async PR diff checks (`avi:bitbucket:created/updated:pullrequest`) and a fast `bitbucket:mergeCheck` gate

## Setup
```bash
cd bitbucket
cp manifest.template.yml manifest.yml
forge register drift-bitbucket   # populates app.id in bitbucket/manifest.yml
forge deploy -e development
forge install --product bitbucket --site <your-workspace>
```

