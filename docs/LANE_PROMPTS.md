# Lane kick-off prompts

Paste one of these into a fresh agent session **started inside that lane's worktree**. Create a worktree with:

```bash
cd ~/Downloads/DevPost/drift
git worktree add ../drift-laneA -b lane-a/engine        # one per lane
cd ../drift-laneA && npm install && claude             # or gemini
```

All prompts assume Phase 0, Phase 1 (spike results in `docs/spikes/`) and **Phase 2.0 (restructure)** are already merged to `main`.

---

## Shared preamble (put this at the top of every prompt)

> You are working on Drift, an Atlassian Forge app. First read `AGENTS.md`, `docs/PLAN.md`, `docs/STRUCTURE.md`, `docs/FORGE_REFERENCE.md` and `docs/spikes/*.md`. Follow AGENTS.md strictly: the layering, file locations from STRUCTURE.md, the contract rules, tests, and the definition of done. Don't deploy. Don't merge. Work in small commits, run `npm run check` before each commit, and finish by opening a PR with `gh pr create` that lists the task ids done, design notes, any new scopes with reasons, and test evidence. If something in the plan is impossible or ambiguous, write the question in the PR description and pick the safest option, rather than inventing Forge APIs.

---

## Phase 2.0: Restructure (integrator, do this first, alone)

> [preamble] Do **Phase 2.0** exactly as listed at the end of `docs/STRUCTURE.md`: split prompts, repo, handlers and seed scripts into the target folders; create `src/types/*` from the existing row and DTO types; add `test/setup.ts` and `test/helpers/{forgeMocks,factories}.ts`; move the tests to `test/unit/**`; add `.nvmrc`, `.env.example`, `vitest.config.ts`, `eslint.config.js`, `.prettierrc`, `.editorconfig`, and an `npm run lint` script; add lint to CI. **No behaviour changes.** `manifest.yml` handler names must keep working (re-export from `src/index.ts`). All tests must stay green.

## Phase 1: Spikes (integrator + agent pair)

> [preamble] Help me run spike **S<N>** from `docs/PLAN.md` Phase 1. Write the smallest code or manifest change needed to answer the question, behind a clearly named temporary action or trigger. Tell me exactly what to deploy and click, then interpret the `forge logs` output I paste back. Record the result in `docs/spikes/S<N>.md` (question, method, result, decision, follow-ups) and update `docs/FORGE_REFERENCE.md` to remove the UNVERIFIED marker. Remove the temporary code afterwards.

## Lane A: Engine (Phase 2)

> [preamble] You own **Lane A, Phase 2 tasks 2.1–2.8**. Order: 2.2 golden set (`eval/golden/*`, extending the Lumen Pay data with tricky near-misses and controls) → 2.1 eval harness (`eval/run.ts` + `npm run eval`, output `eval/reports/latest.md` with per-case results, precision and recall) → 2.4 chunking (`lib/chunk.ts`) → 2.5 supersession (`services/supersession.ts`, `llm/prompts/supersede.ts`, migration v007) → 2.6 settings (migration v004, `db/repo/settings.ts`, `services/settings.ts`) → 2.7 audit (v005) → 2.8 idempotency tests → 2.3 prompt tuning driven by eval numbers. Targets: precision ≥ 0.9, recall ≥ 0.8. Put before/after eval tables in the PR.

## Lane B: Jira experience + assignable agent (Phase 3)

> [preamble] You own **Lane B, Phase 3 tasks 3.1–3.6**. Build the Jira issue panel (UI Kit; `frontend/issue-panel`, `frontend/shared/*`, `handlers/resolvers/issuePanel.ts`) with Dismiss / Resolve / Re-check, writing audit rows. Add comment modes from settings. Implement the assignable agent using the approach recorded in `docs/spikes/S4.md`: on assignment, enqueue a `drift-brief` job that builds a context brief (`services/brief.ts`, `llm/prompts/brief.ts`, `lib/adf.ts`) with relevant decisions, conflicts, linked pages/PRs and owners (call Lane D's `ownership` service if merged, otherwise return the owner account id). Add the transition hook (3.5) and agent prompt v2 (3.6). Resolvers must be fast: never call the LLM in a resolver; enqueue instead.

## Lane C: Bitbucket + MCP (Phase 4)

> [preamble] You own **Lane C, Phase 4 tasks 4.1–4.8**. Use the cross-install design chosen in `docs/spikes/S2.md` (`services/bridge.ts`, plus `handlers/webtriggers/decisionBridge.ts` with `lib/hmac.ts` if option C). Build the PR triggers → `drift-pr` queue → `services/pullRequests.ts`: fetch the diff (`atlassian/bitbucket.ts`), reduce it (`lib/diff.ts`: drop lockfiles, generated, binary and vendored files; keep hunks; cap the size), call `checkChange('diff', …)`, comment (`lib/markdown.ts`), and set the merge check / report per `docs/spikes/S3.md`. Link Jira keys from the PR title/branch (`lib/keys.ts`). Add the `get-context` MCP tool, tune the tool descriptions for coding agents, write `docs/CODING_AGENTS.md`, and build `demo-repo/` + `scripts/seed/bitbucket.mjs` with the 3 demo PRs.

## Lane D: Context graph + stale docs (Phase 5)

> [preamble] You own **Lane D, Phase 5 tasks 5.1–5.6**. Implement `atlassian/teamworkGraph.ts` per `docs/spikes/S5.md` (with REST fallbacks in `services/ownership.ts`), the `links` cache (migration v006, TTL), `services/whyChain.ts` plus the `explain-why` action, `services/staleness.ts` (triggered by PR `fulfilled` and by issue Done with an acknowledged conflict; marks the decision `possibly_stale` and creates one deduplicated Jira task for the page owner), the Confluence byline (`frontend/byline`, `resolvers/byline.ts`), re-index clearing staleness (5.6), and `handlers/scheduled/maintenance.ts`.

## Lane E: Product UI (Phase 6)

> [preamble] You own **Lane E, Phase 6 tasks 6.1–6.4**. Build the decision registry dashboard (`frontend/dashboard/*`, `resolvers/dashboard.ts`): KPI tiles (decisions, open conflicts, possibly stale, dismissal rate) and a searchable, filterable decision table with source link, owner, status and findings count. Build the settings page with a first-run onboarding wizard (pick spaces → index → progress → done), plus icons. Use only `@forge/react` UI Kit components and Atlassian design tokens; check the module props in the docs first. Add screenshots to the PR.

## Lane F: Quality, security, cost (Phase 7, from day 5)

> [preamble] You own **Lane F, Phase 7**. Run the `forge-security-review` skill and fix the findings (especially `asApp` vs `asUser` data exposure in actions and resolvers, web-trigger auth, prompt-injection paths, scopes); write `docs/SECURITY.md`. Run `forge-cost-optimizer`; measure tokens and invocations per page, issue and PR from the logs; write `docs/COST.md`. Raise coverage to the targets, add the integration tests (`test/integration/*`), and the husky pre-commit hook. Finish with the `forge-app-review` skill and fix what it finds.

## Phase 8: Submission assets (integrator + agent)

> [preamble] Help with **Phase 8**: write `marketplace/listing.md`, `marketplace/privacy-policy.md`, `marketplace/security-self-assessment.md`, `docs/ARCHITECTURE.md` (Mermaid diagrams + the §2.1 decision), `docs/DEMO.md`, `CHANGELOG.md`, `scripts/seed/reset.mjs`, and a Devpost write-up draft (`docs/DEVPOST.md`): inspiration, what it does, how we built it, challenges, accomplishments, what we learned, what's next, and the bonus tracks with evidence. Keep the writing plain and specific, with no marketing fluff.
