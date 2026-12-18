import { createHash } from 'node:crypto';
import { addComment, getIssue, issueText } from '../atlassian/jira';
import { getUserProfile } from '../atlassian/users';
import { CONFIG } from '../config';
import * as repo from '../db/repo';
import { buildContextBriefComment } from '../lib/adf';
import { log } from '../lib/log';
import { hash, truncate } from '../lib/text';
import { completeJson } from '../llm/client';
import { BRIEF_SYSTEM, briefUser } from '../llm/prompts';
import { BriefResult } from '../llm/schemas';
import type { DecisionWithSource } from '../types/decision';
import { checkChange, decisionView, selectCandidates } from './checker';
import { getSettings } from './settings';
import { filterByVisibleSpacesForUser, pickVisibleDecisionsForUser } from './visibility';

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

function briefClaimId(issueKey: string, textHash: string): string {
  return createHash('sha256').update(`brief\0${issueKey}\0${textHash}`).digest('hex').slice(0, 32);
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
  const textHash = hash(text);
  const [rawDecisions, dismissals, settings] = await Promise.all([
    repo.listDecisions(),
    repo.dismissalCounts(),
    getSettings(),
  ]);
  const spaceVisible = opts.asUser ? await filterByVisibleSpacesForUser(rawDecisions) : rawDecisions;
  const candidates = opts.asUser
    ? await pickVisibleDecisionsForUser(
        selectCandidates(
          text,
          spaceVisible,
          dismissals,
          spaceVisible.length > CONFIG.candidateDecisions ? spaceVisible.length : CONFIG.candidateDecisions,
        ),
        CONFIG.candidateDecisions,
      )
    : selectCandidates(text, spaceVisible, dismissals);
  if (candidates.length === 0) {
    return {
      status: 'skipped',
      reason: rawDecisions.length === 0 ? 'no decisions indexed yet' : 'no visible decisions for current user',
      relevantDecisions: [],
      conflicts: [],
      openQuestions: [],
      recommendedActions: [],
    };
  }

  const claimId = briefClaimId(issue.key, textHash);
  if (opts.post) {
    const claimed = await repo.claimAudit({
      id: claimId,
      actorAccountId: 'drift-agent',
      action: 'issue.brief_posted',
      targetType: 'jira',
      targetId: issue.key,
      details: { textHash },
    });
    if (!claimed) {
      return {
        status: 'skipped',
        reason: 'brief already posted for current issue text',
        relevantDecisions: [],
        conflicts: [],
        openQuestions: [],
        recommendedActions: [],
      };
    }
  }

  let posted = false;
  try {
    const [checkOutcome, rawBrief] = await Promise.all([
      checkChange('jira-issue', text, {
        preselectedCandidates: candidates,
        totalDecisionsCount: spaceVisible.length,
        settings,
      }),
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
      const ownerNames = new Map<string, string | undefined>();
      const ownerIds = Array.from(new Set(vetted.map((v) => v.decision.owner_account_id).filter(Boolean)));
      await Promise.all(
        ownerIds.map(async (accountId) => {
          const profile = await getUserProfile(accountId);
          ownerNames.set(accountId, profile?.displayName);
        }),
      );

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
            ownerName: v.decision.owner_account_id ? ownerNames.get(v.decision.owner_account_id) : undefined,
            ownerAccountId: v.decision.owner_account_id || undefined,
          })),
          openQuestions: parsed.open_questions,
          recommendedActions: parsed.recommended_actions,
        }),
      );
      posted = true;

      // Persist discovered conflicts/risks so they also appear in the Jira issue panel.
      for (const f of checkOutcome.findings) {
        await repo.claimFinding({
          target_type: 'jira',
          target_id: issue.key,
          decision_id: f.decision.id,
          decision_statement: f.decision.statement,
          verdict: f.verdict,
          explanation: f.explanation,
          suggestion: f.suggestion,
          confidence: f.confidence,
        });
      }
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
  } catch (e) {
    if (opts.post && !posted) {
      // Release brief claim only if the comment has not yet been posted.
      await repo.deleteAuditById(claimId);
    }
    throw e;
  }
}
