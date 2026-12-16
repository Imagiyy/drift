import { addComment, getIssue, issueText } from '../atlassian/jira';
import * as repo from '../db/repo';
import { buildContextBriefComment } from '../lib/adf';
import { log } from '../lib/log';
import { truncate } from '../lib/text';
import { CONFIG } from '../config';
import { completeJson } from '../llm/client';
import { BRIEF_SYSTEM, briefUser } from '../llm/prompts';
import { BriefResult } from '../llm/schemas';
import type { DecisionWithSource } from '../types/decision';
import { checkChange, decisionView, selectCandidates } from './checker';
import { getSettings } from './settings';

export interface ContextBriefOutcome {
  status: 'generated' | 'skipped';
  reason?: string;
  summary?: string;
  relevantDecisions: Array<{
    decision: ReturnType<typeof decisionView>;
    relevance: string;
  }>;
  conflicts: Array<{
    verdict: 'conflict' | 'risk';
    statement: string;
    explanation: string;
  }>;
  openQuestions: string[];
  recommendedActions: string[];
}

export function vetBriefDecisions(
  refs: Array<{ decision_id: string; relevance: string }>,
  candidates: DecisionWithSource[],
): Array<{ decision: DecisionWithSource; relevance: string }> {
  const byId = new Map(candidates.map((d) => [d.id, d]));
  const seen = new Set<string>();
  const out: Array<{ decision: DecisionWithSource; relevance: string }> = [];
  for (const ref of refs) {
    const decision = byId.get(ref.decision_id);
    if (!decision || seen.has(ref.decision_id)) continue;
    seen.add(ref.decision_id);
    out.push({ decision, relevance: ref.relevance });
  }
  return out;
}

export async function generateIssueBrief(
  issueKey: string,
  opts: { post: boolean; asUser?: boolean },
): Promise<ContextBriefOutcome> {
  const issue = await getIssue(issueKey, opts.asUser ?? false);
  if (!issue) {
    return {
      status: 'skipped',
      reason: 'issue not found or not visible',
      relevantDecisions: [],
      conflicts: [],
      openQuestions: [],
      recommendedActions: [],
    };
  }

  const text = issueText(issue);
  const [decisions, dismissals, settings] = await Promise.all([
    repo.listDecisions(),
    repo.dismissalCounts(),
    getSettings(),
  ]);
  const candidates = selectCandidates(text, decisions, dismissals);
  if (candidates.length === 0) {
    return {
      status: 'skipped',
      reason: 'no decisions indexed yet',
      relevantDecisions: [],
      conflicts: [],
      openQuestions: [],
      recommendedActions: [],
    };
  }

  const [checkOutcome, rawBrief] = await Promise.all([
    checkChange('jira-issue', text),
    completeJson(
      settings.extractModel,
      BRIEF_SYSTEM,
      briefUser(
        issue.key,
        truncate(text, CONFIG.maxChangeChars),
        candidates.map((d) => ({
          id: d.id,
          statement: d.statement,
          scope: d.scope,
          rationale: d.rationale,
          pageTitle: d.page_title,
        })),
      ),
      2500,
    ),
  ]);

  const parsed = BriefResult.parse(rawBrief);
  const vetted = vetBriefDecisions(parsed.relevant_decisions, candidates);
  const conflicts = checkOutcome.findings.map((f) => ({
    verdict: f.verdict,
    statement: f.decision.statement,
    explanation: f.explanation,
  }));

  if (opts.post) {
    await addComment(
      issue.key,
      buildContextBriefComment({
        issueKey: issue.key,
        summary: parsed.summary,
        conflicts,
        decisions: vetted.map((v) => ({
          statement: v.decision.statement,
          relevance: v.relevance,
          pageTitle: v.decision.page_title,
          pageUrl: v.decision.page_url,
          ownerAccountId: v.decision.owner_account_id || undefined,
        })),
        openQuestions: parsed.open_questions,
        recommendedActions: parsed.recommended_actions,
      }),
    );
    await repo.insertAudit({
      actorAccountId: 'drift-agent',
      action: 'issue.brief_posted',
      targetType: 'jira',
      targetId: issue.key,
      details: { decisions: vetted.length, conflicts: conflicts.length },
    });
    log.info('brief.posted', { issueKey: issue.key, decisions: vetted.length, conflicts: conflicts.length });
  }

  return {
    status: 'generated',
    summary: parsed.summary,
    relevantDecisions: vetted.map((v) => ({
      decision: decisionView(v.decision),
      relevance: v.relevance,
    })),
    conflicts,
    openQuestions: parsed.open_questions,
    recommendedActions: parsed.recommended_actions,
  };
}
