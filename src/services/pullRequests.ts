import { createHash } from 'node:crypto';
import { addPullRequestComment, getPullRequest, getPullRequestDiff } from '../atlassian/bitbucket';
import { CONFIG } from '../config';
import * as repo from '../db/repo';
import { reduceDiff } from '../lib/diff';
import { extractJiraKeys } from '../lib/keys';
import { log } from '../lib/log';
import { buildPrFindingsMarkdown } from '../lib/markdown';
import { hash } from '../lib/text';
import type { FindingContext, PrCheckOutcome } from '../types/finding';
import { resolveDecisionsForPullRequest } from './bridge';
import { checkChange, type EnrichedFinding } from './checker';
import { getSettings } from './settings';

export function prTargetId(workspace: string, repoSlug: string, prId: number): string {
  return `${workspace}/${repoSlug}#${prId}`;
}

export interface CheckPullRequestParams {
  workspace: string;
  repoSlug: string;
  prId: number;
  post?: boolean;
  force?: boolean;
}

/**
 * Fetch a Bitbucket PR + diff, reduce noise files, resolve decisions (Forge SQL +
 * Option D repo ADRs), check for contradictions, claim deduplicated findings,
 * link referenced Jira keys, and post one Markdown comment.
 */
export async function checkPullRequest(params: CheckPullRequestParams): Promise<PrCheckOutcome> {
  const { workspace, repoSlug, prId, post = true, force = false } = params;
  const pr = await getPullRequest(workspace, repoSlug, prId);
  if (!pr) return { status: 'skipped', reason: 'pull request not found' };
  if (pr.state.toUpperCase() === 'DECLINED' || pr.state.toUpperCase() === 'MERGED') {
    return { status: 'skipped', reason: `pull request is ${pr.state}` };
  }

  const rawDiff = await getPullRequestDiff(workspace, repoSlug, prId);
  const reduced = reduceDiff(rawDiff);
  const changeText = [
    `Pull Request #${pr.id}: ${pr.title}`,
    `Branches: ${pr.sourceBranch} -> ${pr.destinationBranch}`,
    pr.description ? `Description:\n${pr.description}` : '',
    reduced.text ? `Diff:\n${reduced.text}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  if (changeText.length < CONFIG.minIssueTextChars) {
    return { status: 'skipped', reason: 'not enough text or diff to check' };
  }

  const targetId = prTargetId(workspace, repoSlug, prId);
  const checkKey = `pr:${targetId}`;
  const textHash = hash(changeText);
  if (post && !force) {
    const existingHash = await repo.getIssueCheckHash(checkKey);
    if (existingHash === textHash) return { status: 'skipped', reason: 'unchanged' };
  }

  const repoWebUrl = pr.url ? pr.url.replace(/\/pull-requests\/\d+.*$/, '') : undefined;
  const { decisions, decisionsSource } = await resolveDecisionsForPullRequest({
    workspace,
    repoSlug,
    ref: pr.sourceCommit || pr.sourceBranch || pr.destinationBranch || 'main',
    repoWebUrl,
  });

  if (decisions.length === 0) {
    if (post) await repo.upsertIssueCheckHash(checkKey, textHash);
    return { status: 'clean', considered: 0, decisionsSource };
  }

  const { findings, considered } = await checkChange('diff', changeText);
  if (findings.length === 0) {
    if (post) await repo.upsertIssueCheckHash(checkKey, textHash);
    return { status: 'clean', considered, decisionsSource };
  }

  const jiraKeys = extractJiraKeys([pr.title, pr.sourceBranch, pr.description]);

  if (!post) {
    return {
      status: 'flagged',
      posted: 0,
      linkedIssues: jiraKeys,
      decisionsSource,
      findings: findings.map((f) => ({ ...f, findingId: '' })),
    };
  }

  const contextObj: FindingContext = {
    repo: `${workspace}/${repoSlug}`,
    workspace,
    prId,
    prTitle: pr.title,
    prUrl: pr.url,
    sourceBranch: pr.sourceBranch,
    files: reduced.keptFiles.slice(0, 30),
    jiraKeys,
  };
  const contextJson = JSON.stringify(contextObj);

  const already = await repo.reportedDecisionIds('bitbucket-pr', targetId);
  const fresh = findings.filter((f) => !already.has(f.decision.id));
  const claimed: Array<EnrichedFinding & { findingId: string }> = [];
  const claimedMirrorIds: string[] = [];

  for (const f of fresh) {
    const res = await repo.claimFinding({
      target_type: 'bitbucket-pr',
      target_id: targetId,
      decision_id: f.decision.id,
      decision_statement: f.decision.statement,
      verdict: f.verdict,
      explanation: f.explanation,
      suggestion: f.suggestion,
      confidence: f.confidence,
      context: contextJson,
    });
    if (res.claimed) {
      claimed.push({ ...f, findingId: res.id });
      for (const issueKey of jiraKeys) {
        const mirror = await repo.claimFinding({
          target_type: 'jira',
          target_id: issueKey,
          decision_id: f.decision.id,
          decision_statement: f.decision.statement,
          verdict: f.verdict,
          explanation: `[PR #${pr.id}: ${pr.title}] ${f.explanation}`,
          suggestion: f.suggestion,
          confidence: f.confidence,
          context: contextJson,
        });
        if (mirror.claimed) claimedMirrorIds.push(mirror.id);
      }
    }
  }

  for (const issueKey of jiraKeys) {
    if (claimed.length === 0) break;
    const linkId = createHash('sha256').update(`pr-link\0${targetId}\0${issueKey}`).digest('hex').slice(0, 32);
    await repo.claimAudit({
      id: linkId,
      actorAccountId: 'drift-system',
      action: 'pr.linked_to_issue',
      targetType: 'jira',
      targetId: issueKey,
      details: {
        prTargetId: targetId,
        prId,
        repo: `${workspace}/${repoSlug}`,
        prUrl: pr.url,
        findingIds: claimed.map((c) => c.findingId),
      },
    });
  }

  if (claimed.length > 0) {
    const settings = await getSettings();
    if (settings.commentMode === 'comment') {
      try {
        await addPullRequestComment(
          workspace,
          repoSlug,
          prId,
          buildPrFindingsMarkdown(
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
        for (const f of claimed) await repo.deleteFindingById(f.findingId);
        for (const id of claimedMirrorIds) await repo.deleteFindingById(id);
        throw e;
      }
    }
  }

  await repo.upsertIssueCheckHash(checkKey, textHash);
  log.info('check.pull_request', {
    targetId,
    findings: findings.length,
    posted: claimed.length,
    linkedIssues: jiraKeys,
    decisionsSource,
  });
  return { status: 'flagged', posted: claimed.length, linkedIssues: jiraKeys, decisionsSource, findings: claimed };
}

/** Fast non-LLM merge check gate based on open conflict findings recorded in Forge SQL. */
export async function evaluateMergeCheck(
  workspace: string,
  repoSlug: string,
  prId: number,
): Promise<{ success: boolean; message: string }> {
  const targetId = prTargetId(workspace, repoSlug, prId);
  const findings = await repo.listFindings('bitbucket-pr', targetId);
  const openConflicts = findings.filter((f) => f.status === 'open' && f.verdict === 'conflict');

  if (openConflicts.length === 0) {
    return {
      success: true,
      message: 'Drift: no open architectural decision conflicts on this PR.',
    };
  }

  const topStatements = openConflicts
    .slice(0, 2)
    .map((f) => `"${f.decision_statement}"`)
    .join('; ');
  return {
    success: false,
    message: `Drift found ${openConflicts.length} open decision conflict${openConflicts.length === 1 ? '' : 's'}: ${topStatements}`,
  };
}
