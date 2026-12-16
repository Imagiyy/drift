import * as repo from '../db/repo';
import { log } from '../lib/log';
import { rank } from '../lib/rank';
import { completeJson } from '../llm/client';
import { SUPERSEDE_SYSTEM, supersedeUser } from '../llm/prompts';
import { parseEach, SupersessionMatch, SupersessionResult } from '../llm/schemas';
import type { DecisionWithSource } from '../types/decision';
import { getSettings } from './settings';

export interface ValidSupersession {
  oldDecisionId: string;
  supersededById: string;
  reason: string;
}

/** Validate model supersession picks against real candidate ids and new decision indices. */
export function vetSupersessions(
  raw: unknown[],
  candidates: DecisionWithSource[],
  newDecisionIds: string[],
): ValidSupersession[] {
  const validOldIds = new Set(candidates.map((c) => c.id));
  const { ok } = parseEach(raw, SupersessionMatch);
  const seen = new Set<string>();
  const out: ValidSupersession[] = [];
  for (const m of ok) {
    const newId = newDecisionIds[m.new_decision_index];
    if (!newId || !validOldIds.has(m.old_decision_id) || seen.has(m.old_decision_id)) continue;
    seen.add(m.old_decision_id);
    out.push({ oldDecisionId: m.old_decision_id, supersededById: newId, reason: m.reason });
  }
  return out;
}

/**
 * Compare newly indexed decisions on `pageId` against active decisions from
 * other pages and mark replaced decisions as `superseded`.
 */
export async function detectAndMarkSupersessions(
  pageId: string,
  newDecisions: Array<{ id: string; statement: string; scope: string; rationale: string }>,
): Promise<number> {
  if (newDecisions.length === 0) return 0;
  const all = await repo.listDecisions(2000, false);
  const others = all.filter((d) => d.page_id !== pageId);
  if (others.length === 0) return 0;

  const query = newDecisions.map((d) => `${d.statement} ${d.scope}`).join(' ');
  const candidates = rank(
    query,
    others.map((d) => ({ ...d, text: `${d.statement} ${d.scope} ${d.tags.replace(/,/g, ' ')}` })),
    15,
  );
  if (candidates.length === 0) return 0;

  const settings = await getSettings();
  const out = SupersessionResult.parse(
    await completeJson(
      settings.extractModel,
      SUPERSEDE_SYSTEM,
      supersedeUser(
        newDecisions,
        candidates.map((d) => ({
          id: d.id,
          statement: d.statement,
          scope: d.scope,
          rationale: d.rationale,
          pageTitle: d.page_title,
        })),
      ),
      2000,
    ),
  );

  const valid = vetSupersessions(
    out.superseded,
    candidates,
    newDecisions.map((d) => d.id),
  );
  if (valid.length === 0) return 0;

  const count = await repo.markDecisionsSuperseded(valid);
  log.info('supersession.marked', { pageId, count, ids: valid.map((v) => v.oldDecisionId) });
  return count;
}
