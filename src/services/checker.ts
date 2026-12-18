import { CONFIG } from '../config';
import * as repo from '../db/repo';
import type { Decision, DecisionWithSource } from '../types/decision';
import type { CheckOutcome, EnrichedFinding, Finding } from '../types/finding';
import type { ChangeKind } from '../types/change';
import type { Settings } from '../types/settings';
import { rank } from '../lib/rank';
import { truncate } from '../lib/text';
import { completeJson } from '../llm/client';
import { CHECK_SYSTEM, checkUser } from '../llm/prompts';
import { CheckFinding, CheckResult, parseEach } from '../llm/schemas';
import { getSettings } from './settings';
import { filterByVisibleSpacesForUser, pickVisibleDecisionsForUser } from './visibility';

export type { CheckOutcome, EnrichedFinding };

export function decisionSearchText(d: DecisionWithSource): string {
  return [d.statement, d.scope, d.tags.replace(/,/g, ' '), d.rationale, d.page_title].join(' ');
}

/**
 * Rank decisions against `change` by BM25 score with dismissal down-weighting,
 * without short-circuiting when all decisions would fit in `k`.
 */
export function rankCandidates(
  change: string,
  decisions: DecisionWithSource[],
  dismissals: Map<string, number>,
  k: number = decisions.length,
): DecisionWithSource[] {
  if (decisions.length === 0 || k <= 0) return [];
  const ranked = rank(
    change,
    decisions.map((d) => ({ ...d, text: decisionSearchText(d) })),
    Math.min(decisions.length, Math.max(k * 2, CONFIG.candidateDecisions * 2)),
  );
  return ranked
    .map((d) => ({ d, score: d.score / (1 + (dismissals.get(d.id) ?? 0)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map(({ d }) => d);
}

/**
 * Pick the decisions worth showing the model. Small logs go in whole (recall
 * matters more than cost there); larger ones are BM25-ranked against the change.
 * Decisions humans have repeatedly dismissed get demoted.
 */
export function selectCandidates(
  change: string,
  decisions: DecisionWithSource[],
  dismissals: Map<string, number>,
  k: number = CONFIG.candidateDecisions,
): DecisionWithSource[] {
  if (decisions.length <= k) return decisions;
  return rankCandidates(change, decisions, dismissals, k);
}

/** Validate model output: real decision ids, confident, one finding per decision. */
export function vetFindings(
  raw: unknown[],
  candidates: DecisionWithSource[],
  minConfidence: number = CONFIG.minFindingConfidence,
): EnrichedFinding[] {
  const byId = new Map(candidates.map((d) => [d.id, d]));
  const { ok } = parseEach(raw, CheckFinding);
  const seen = new Set<string>();
  const out: EnrichedFinding[] = [];
  for (const f of ok) {
    const decision = byId.get(f.decision_id);
    if (!decision || f.confidence < minConfidence || seen.has(f.decision_id)) continue;
    seen.add(f.decision_id);
    out.push({ ...f, decision });
  }
  // Conflicts first, then by confidence.
  return out.sort((a, b) =>
    a.verdict === b.verdict ? b.confidence - a.confidence : a.verdict === 'conflict' ? -1 : 1,
  );
}

export async function checkChange(
  kind: ChangeKind,
  change: string,
  opts: {
    filterForUser?: boolean;
    decisions?: DecisionWithSource[];
    dismissals?: Map<string, number>;
    settings?: Settings;
    preselectedCandidates?: DecisionWithSource[];
    totalDecisionsCount?: number;
  } = {},
): Promise<CheckOutcome> {
  let settings = opts.settings;
  let candidates = opts.preselectedCandidates;
  let totalDecisions = opts.totalDecisionsCount ?? candidates?.length ?? 0;

  if (!candidates) {
    const [rawDecisions, dismissals, loadedSettings] = await Promise.all([
      opts.decisions ? Promise.resolve(opts.decisions) : repo.listDecisions(),
      opts.dismissals ? Promise.resolve(opts.dismissals) : repo.dismissalCounts(),
      settings ? Promise.resolve(settings) : getSettings(),
    ]);
    settings = loadedSettings;
    const spaceVisible = opts.filterForUser ? await filterByVisibleSpacesForUser(rawDecisions) : rawDecisions;
    totalDecisions = spaceVisible.length;
    candidates = opts.filterForUser
      ? await pickVisibleDecisionsForUser(
          spaceVisible.length > CONFIG.candidateDecisions
            ? rankCandidates(change, spaceVisible, dismissals)
            : spaceVisible,
          CONFIG.candidateDecisions,
        )
      : selectCandidates(change, spaceVisible, dismissals);
  } else if (!settings) {
    settings = await getSettings();
  }

  if (candidates.length === 0) return { findings: [], considered: 0, totalDecisions };

  const out = CheckResult.parse(
    await completeJson(
      settings.checkModel,
      CHECK_SYSTEM,
      checkUser(
        kind,
        truncate(change, CONFIG.maxChangeChars),
        candidates.map((d) => ({
          id: d.id,
          statement: d.statement,
          scope: d.scope,
          rationale: d.rationale,
          pageTitle: d.page_title,
        })),
      ),
    ),
  );
  return {
    findings: vetFindings(out.findings, candidates, settings.minFindingConfidence),
    considered: candidates.length,
    totalDecisions,
  };
}

/** Plain-JSON view of decisions, for Rovo / MCP consumers. */
export function decisionView(d: DecisionWithSource): Decision {
  return {
    id: d.id,
    decision: d.statement,
    rationale: d.rationale || undefined,
    scope: d.scope || undefined,
    quote: d.source_quote,
    source: { title: d.page_title, url: d.page_url },
    ownerAccountId: d.owner_account_id || undefined,
  };
}

export function findingView(f: EnrichedFinding, findingId?: string): Finding {
  return {
    findingId,
    verdict: f.verdict,
    confidence: f.confidence,
    explanation: f.explanation,
    suggestion: f.suggestion || undefined,
    decision: decisionView(f.decision),
  };
}
