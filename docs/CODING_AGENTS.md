# Using Drift with AI Coding Agents (Claude Code, Cursor, Codex)

Drift exposes read-only architectural decision guardrails over Atlassian's hosted MCP endpoint (`rovo:mcp`), so AI coding agents check Confluence ADRs and past findings **before** writing conflicting code.

## 1. Enable the MCP server on your Atlassian site (one-time admin step)
1. Open **Atlassian Administration** (`admin.atlassian.com`) → **Apps** → **Sites** → your site → **Connected apps**.
2. Select **Drift** and enable its MCP tools (`rovo:mcp` tools are disabled by default until an admin turns them on).

## 2. Connect your coding agent

### Claude Code
```bash
claude mcp add --transport http drift https://mcp.atlassian.com/forge/c2d3b99a-a815-4d31-b034-e3b7072953ad
```
Inside Claude Code, run `/mcp` and complete the Atlassian OAuth 2.1 login. Your own Atlassian permissions apply.

### Available read-only MCP tools (`drift-mcp`)
| Tool | When agents should call it |
|---|---|
| `get-context` | Before editing a file, service, or ticket (`target`: path, module, or `PAY-12`). Returns matching decisions and open findings. |
| `find-decisions` | When asking why a technology, boundary, or convention exists (`query`). |
| `check-change` | Before committing or opening a PR (`change`: git diff or plan, `kind`: `diff` \| `plan`). |
| `check-issue` | When starting work on a Jira ticket (`issueKey`). |
| `context-brief` | To assemble a full decision brief for a Jira issue (`issueKey`). |
| `explain-why` | To trace the decision chain (`Jira issue -> Confluence page -> decision -> owner & team`) for a `target`. Pull request findings are handled by the separate Bitbucket companion app. |
| `drift-status` | Health and count of indexed pages, decisions, and open findings visible to the caller. |

## 3. Drop-in rules snippet (`CLAUDE.md` / `.cursorrules` / `AGENTS.md`)

Paste this section into your repository's agent instructions file:

```markdown
## Architectural decisions (Drift MCP)
- Before modifying an unfamiliar service, storage layer, or API boundary, call Drift's `get-context` (with the file paths or topic) or `find-decisions`.
- Never violate an accepted ADR verbatim quote without explicitly calling it out to the user first.
- Before committing non-trivial changes or opening a pull request, run `git diff` and pass it to Drift's `check-change` tool (`kind: "diff"`). Resolve or explain any reported conflicts before finishing.
```

