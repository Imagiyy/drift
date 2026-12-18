import { createHash } from 'node:crypto';
import { addComment, getIssue, issueText } from '../atlassian/jira';
import { CONFIG } from '../config';
import * as repo from '../db/repo';
import { buildDoneConflictPromptComment, buildFindingsComment } from '../lib/adf';
import { log } from '../lib/log';
import { hash } from '../lib/text';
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
  { post, asUser, force }: { post: boolean; asUser?: boolean; force?: boolean },
): Promise<IssueCheckOutcome> {
  const issue = await getIssue(issueKey, asUser ?? false);
  if (!issue) return { status: 'skipped', reason: 'issue not found' };
  const text = issueText(issue);
  if (text.length < CONFIG.minIssueTextChars) return { status: 'skipped', reason: 'not enough text to check' };

  const textHash = hash(text);
  if (post && !force) {
    const existingHash = await repo.getIssueCheckHash(issue.key);
    if (existingHash === textHash) return { status: 'skipped', reason: 'unchanged' };
  }

  const settings = await getSettings();
  const { findings, considered, totalDecisions } = await checkChange('jira-issue', text, {
    filterForUser: asUser ?? false,
    settings,
  });
  if (findings.length === 0) {
    if (post) {
      await repo.resolveObsoleteOpenFindings('jira', issue.key, []);
      await repo.upsertIssueCheckHash(issue.key, textHash, considered, totalDecisions);
    }
    return { status: 'clean', considered, totalDecisions };
  }

  if (!post) {
    return {
      status: 'flagged',
      posted: 0,
      considered,
      totalDecisions,
      findings: findings.map((f) => ({ ...f, findingId: '' })),
    };
  }

  await repo.resolveObsoleteOpenFindings(
    'jira',
    issue.key,
    findings.map((f) => f.decision.id),
  );
  const already = await repo.reportedDecisionIds('jira', issue.key);
  const fresh = findings.filter((f) => !already.has(f.decision.id));
  const claimed: Array<EnrichedFinding & { findingId: string }> = [];

  for (const f of fresh) {
    const res = await repo.claimFinding({
      target_type: 'jira',
      target_id: issue.key,
      decision_id: f.decision.id,
      decision_statement: f.decision.statement,
      verdict: f.verdict,
      explanation: f.explanation,
      suggestion: f.suggestion,
      confidence: f.confidence,
    });
    if (res.claimed) claimed.push({ ...f, findingId: res.id });
  }

  if (claimed.length > 0 && settings.commentMode === 'comment') {
    try {
      await addComment(
        issue.key,
        buildFindingsComment(
          claimed.map((f) => ({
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
    } catch (e) {
      // Release claimed rows so a retry can re-claim and post the comment cleanly.
      for (const f of claimed) {
        await repo.deleteFindingById(f.findingId);
      }
      throw e;
    }
  }

  await repo.upsertIssueCheckHash(issue.key, textHash, considered, totalDecisions);
  log.info('check.issue', { issueKey, findings: findings.length, posted: claimed.length });
  return { status: 'flagged', posted: claimed.length, considered, totalDecisions, findings: claimed };
}

/**
 * When an issue with open conflict findings moves to Done, ask once whether
 * the underlying decision page should be updated (feeds stale-doc detection).
 */
export async function promptDecisionUpdateOnDone(
  issueKey: string,
): Promise<{ status: 'prompted' | 'skipped'; count?: number }> {
  const settings = await getSettings();
  if (settings.commentMode !== 'comment') return { status: 'skipped' };

  const existingFindings = await repo.listFindings('jira', issueKey);
  const openConflicts = existingFindings.filter((f) => f.status === 'open' && f.verdict === 'conflict');
  if (openConflicts.length === 0) return { status: 'skipped' };

  const claimId = createHash('sha256').update(`done-prompt\0${issueKey}`).digest('hex').slice(0, 32);
  const claimed = await repo.claimAudit({
    id: claimId,
    actorAccountId: 'drift-system',
    action: 'issue.done_prompted',
    targetType: 'jira',
    targetId: issueKey,
    details: { conflictIds: openConflicts.map((f) => f.id) },
  });
  if (!claimed) return { status: 'skipped' };

  let posted = false;
  try {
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
    posted = true;
    log.info('issue.done_prompted', { issueKey, conflicts: openConflicts.length });
    return { status: 'prompted', count: openConflicts.length };
  } catch (e) {
    if (!posted) await repo.deleteAuditById(claimId);
    throw e;
  }
}
