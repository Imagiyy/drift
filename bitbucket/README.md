# Drift Bitbucket Companion App

Forge forbids mixing **Bitbucket workspace scopes** (`read:pullrequest:bitbucket`, `write:pullrequest:bitbucket`, `read:repository:bitbucket`) with **Jira/Confluence site scopes** (`MANIFEST_INVALID_RULE`). See [`docs/spikes/S2.md`](../docs/spikes/S2.md).

This directory isolates the Bitbucket Cloud companion app while reusing `../src/` modules directly:
- Indexes in-repo ADRs (`docs/decisions/*.md` / `docs/adr/*.md`) strictly from the PR's **destination branch** (`read:repository:bitbucket`, Option D) so unmerged PRs cannot rewrite the rules they are checked against
- Supports replay-protected, HMAC-signed inbound decision snapshots via static `decision-bridge` webtrigger (preserving **Runs on Atlassian**)
- Runs async PR diff checks (`avi:bitbucket:created/updated:pullrequest`) citing referenced Jira keys in PR comments and enforces `bitbucket:mergeCheck`
- Runs Bitbucket-native stale-doc detection on PR merge (`avi:bitbucket:fulfilled:pullrequest` -> `drift-stale` queue -> marks repo ADRs `possibly_stale` in Bitbucket SQL and comments on the merged PR; because Forge isolates Bitbucket SQL/scopes from Jira/Confluence site installs, it does not write across apps)

## Setup
```bash
cd bitbucket
cp manifest.template.yml manifest.yml
forge register drift-bitbucket   # populates app.id in bitbucket/manifest.yml
forge deploy -e development
forge install --product bitbucket --site <your-workspace>
```

