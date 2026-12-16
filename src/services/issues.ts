import { randomUUID } from 'node:crypto';
import { addComment, getIssue, issueText } from '../atlassian/jira';
import { CONFIG } from '../config';
import * as repo from '../db/repo';
import { buildDoneConflictPromptComment, buildFindingsComment } from '../lib/adf';
import { log } from '../lib/log';
import { checkChange, type EnrichedFinding } from './checker';
import { getSettings } from './settings';
import type { IssueCheckOutcome } from '../types/finding';

export type { IssueCheckOutcome };

/**
 * Check a Jira issue against the decision log and comment once per new finding.
 * `post=false` is used by the Rovo agent to preview without side effects.
 */
export async function checkIssue(
  issueKey: string,
  { post, asUser }: { post: boolean; asUser?: boolean },
): Promise<IssueCheckOutcome> {
  const issue = await getIssue(issueKey, asUser ?? false);
  if (!issue) return { status: 'skipped', reason: 'issue not found' };
  const text = issueText(issue);
  if (text.length < CONFIG.minIssueTextChars) return { status: 'skipped', reason: 'not enough text to check' };

  const { findings, considered } = await checkChange('jira-issue', text);
  if (findings.length === 0) return { status: 'clean', considered };

  if (!post) {
    return { status: 'flagged', posted: 0, findings: findings.map((f) => ({ ...f, findingId: '' })) };
  }

  const already = await repo.reportedDecisionIds('jira', issue.key);
  const fresh = findings.filter((f) => !already.has(f.decision.id));
  const withIds: Array<EnrichedFinding & { findingId: string }> = fresh.map((f) => ({
    ...f,
    findingId: randomUUID(),
  }));

  if (withIds.length > 0) {
    const settings = await getSettings();
    if (settings.commentMode === 'comment') {
      await addComment(
        issue.key,
        buildFindingsComment(
          withIds.map((f) => ({
            verdict: f.verdict,
            decisionStatement: f.decision.statement,
            explanation: f.explanation,
            suggestion: f.suggestion,
            confidence: f.confidence,
            pageTitle: f.decision.page_title,
            pageUrl: f.decision.page_url,
            sourceQuote: f.decision.source_quote,
            findingId: f.findingId,
          })),
        ),
      );
    }
  }

  for (const f of withIds) {
    await repo.insertFinding({
      id: f.findingId,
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
  log.info('check.issue', { issueKey, findings: findings.length, posted: withIds.length });
  return { status: 'flagged', posted: withIds.length, findings: withIds };
}

/**
 * When an issue with open conflict findings moves to Done, ask once whether
 * the underlying decision page should be updated (feeds stale-doc detection).
 */
export async function promptDecisionUpdateOnDone(issueKey: string): Promise<{ status: 'prompted' | 'skipped'; count?: number }> {
  const existingFindings = await repo.listFindings('jira', issueKey);
  const openConflicts = existingFindings.filter((f) => f.status === 'open' && f.verdict === 'conflict');
  if (openConflicts.length === 0) return { status: 'skipped' };

  const audits = await repo.listAudit(100);
  const alreadyPrompted = audits.some(
    (a) => a.action === 'issue.done_prompted' && a.target_type === 'jira' && a.target_id === issueKey,
  );
  if (alreadyPrompted) return { status: 'skipped' };

  const decisions = await repo.listDecisions();
  const byId = new Map(decisions.map((d) => [d.id, d]));

  await addComment(
    issueKey,
    buildDoneConflictPromptComment(
      issueKey,
      openConflicts.map((f) => {
        const d = byId.get(f.decision_id);
        return {
          decisionStatement: f.decision_statement,
          pageTitle: d?.page_title ?? 'Decision record',
          pageUrl: d?.page_url ?? '',
          findingId: f.id,
        };
      }),
    ),
  );

  await repo.insertAudit({
    actorAccountId: 'drift-system',
    action: 'issue.done_prompted',
    targetType: 'jira',
    targetId: issueKey,
    details: { conflictIds: openConflicts.map((f) => f.id) },
  });
  log.info('issue.done_prompted', { issueKey, conflicts: openConflicts.length });
  return { status: 'prompted', count: openConflicts.length };
}
