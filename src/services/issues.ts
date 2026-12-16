import { addComment, getIssue, issueText } from '../atlassian/jira';
import { CONFIG } from '../config';
import * as repo from '../db/repo';
import { buildFindingsComment } from '../lib/adf';
import { log } from '../lib/log';
import { checkChange, type EnrichedFinding } from './checker';
import { getSettings } from './settings';
import type { IssueCheckOutcome } from '../types/finding';

export type { IssueCheckOutcome };

/**
 * Check a Jira issue against the decision log and comment once per new finding.
 * `post=false` is used by the Rovo agent to preview without side effects.
 */
export async function checkIssue(issueKey: string, { post }: { post: boolean }): Promise<IssueCheckOutcome> {
  const issue = await getIssue(issueKey);
  if (!issue) return { status: 'skipped', reason: 'issue not found' };
  const text = issueText(issue);
  if (text.length < CONFIG.minIssueTextChars) return { status: 'skipped', reason: 'not enough text to check' };

  const { findings, considered } = await checkChange('jira-issue', text);
  if (findings.length === 0) return { status: 'clean', considered };

  const already = await repo.reportedDecisionIds('jira', issue.key);
  const fresh = findings.filter((f) => !already.has(f.decision.id));
  const withIds: Array<EnrichedFinding & { findingId: string }> = [];

  if (!post) {
    return { status: 'flagged', posted: 0, findings: findings.map((f) => ({ ...f, findingId: '' })) };
  }

  for (const f of fresh) {
    const findingId = await repo.insertFinding({
      target_type: 'jira',
      target_id: issue.key,
      decision_id: f.decision.id,
      decision_statement: f.decision.statement,
      verdict: f.verdict,
      explanation: f.explanation,
      suggestion: f.suggestion,
      confidence: f.confidence,
    });
    withIds.push({ ...f, findingId });
  }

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
  log.info('check.issue', { issueKey, findings: findings.length, posted: withIds.length });
  return { status: 'flagged', posted: withIds.length, findings: withIds };
}
