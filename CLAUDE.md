# CLAUDE.md

All project rules live in **[AGENTS.md](AGENTS.md)**: read it first, then `docs/PLAN.md`, `docs/STRUCTURE.md` and `docs/FORGE_REFERENCE.md`.

Claude Code specifics:
- Use the Forge skills when relevant: `forge-app-builder` (new modules/features), `forge-debugger` (deploy/runtime errors), `forge-security-review`, `forge-cost-optimizer`, `forge-app-review` (Phase 7).
- Run `npm run check` before saying a task is done, and show its output.
- Do not run `forge deploy`, `forge install` or `forge tunnel` unless the user asks; the integrator does those.
- Do not merge PRs. Open them with `gh pr create` and stop.
- Keep each session in its lane's worktree and task ids (see `docs/LANE_PROMPTS.md`).
