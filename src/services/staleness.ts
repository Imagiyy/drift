import { createHash } from 'node:crypto';
import { getPullRequest, getPullRequestDiff } from '../atlassian/bitbucket';
import { updateBylineProperty } from '../atlassian/confluence';
import { createIssueTask, getIssue, issueText } from '../atlassian/jira';
import { CONFIG } from '../config';
import * as repo from '../db/repo';
import { buildStaleDecisionTaskAdf } from '../lib/adf';
import { reduceDiff } from '../lib/diff';
import { extractJiraKeys } from '../lib/keys';
import { errMessage, log } from '../lib/log';
import { truncate } from '../lib/text';
import { completeJson } from '../llm/client';
import { STALE_SYSTEM, staleUser } from '../llm/prompts';
import { parseEach, StaleCheckResult, StaleDecisionMatch } from '../llm/schemas';
import type { DecisionWithSource } from '../types/decision';
import { selectCandidates } from './checker';
import { resolvePageOwnership } from './ownership';
import { getSettings } from './settings';

export function vetStaleMatches(
  raw: unknown[],
  candidates: DecisionWithSource[],
  minConfidence = CONFIG.minStaleConfidence,
): Array<{ decision: DecisionWithSource; reason: string }> {
  const byId = new Map(candidates.map((d) => [d.id, d]));
  const { ok } = parseEach(raw, StaleDecisionMatch);
  const seen = new Set<string>();
  const out: Array<{ decision: DecisionWithSource; reason: string }> = [];

  for (const item of ok) {
    if (!item.stale || item.confidence < minConfidence || seen.has(item.decision_id)) continue;
    const dec = byId.get(item.decision_id);
    if (!dec) continue;
    seen.add(item.decision_id);
    out.push({ decision: dec, reason: item.reason });
  }
  return out;
}

/** Update Confluence byline property text (`Drift: N decisions · K possibly stale`). */
export async function syncPageByline(pageId: string): Promise<void> {
  if (pageId.startsWith('repo:')) return;
  try {
    const decisions = await repo.listPageDecisions(pageId, false);
    const total = decisions.length;
    const stale = decisions.filter((d) => d.status === 'possibly_stale').length;
    const base = total === 1 ? 'Drift: 1 decision' : `Drift: ${total} decisions`;
    const title = stale > 0 ? `${base} · ${stale} possibly stale` : base;
    const tooltip =
      stale > 0
        ? `${total} documented decision(s), ${stale} flagged as possibly stale`
        : `${total} documented decision(s)`;
    await updateBylineProperty(pageId, title, tooltip);
  } catch (e) {
    log.warn('byline.sync.failed', { pageId, error: errMessage(e) });
  }
}

/** Create one deduplicated Jira follow-up task assigned to the page owner per stale decision. */
export async function ensureStaleDecisionTask(
  decision: DecisionWithSource,
  opts: { triggerRef: string; triggerUrl?: string; projectKey?: string },
): Promise<{ status: 'created' | 'skipped'; issueKey?: string }> {
  const claimId = createHash('sha256').update(`stale-task\0${decision.id}`).digest('hex').slice(0, 32);
  const claimed = await repo.claimAudit({
    id: claimId,
    actorAccountId: 'drift-system',
    action: 'decision.stale_task_created',
    targetType: 'decision',
    targetId: decision.id,
    details: { triggerRef: opts.triggerRef, pageId: decision.page_id },
  });
  if (!claimed) return { status: 'skipped' };

  let created = false;
  try {
    const projectKey = opts.projectKey || extractJiraKeys([opts.triggerRef])[0]?.split('-')[0] || 'PAY';
    const ownership = await resolvePageOwnership(decision.page_id);
    const summary = `Update possibly stale decision: ${decision.statement}`.slice(0, 200);
    const descriptionAdf = buildStaleDecisionTaskAdf({
      decisionStatement: decision.statement,
      sourceQuote: decision.source_quote,
      staleReason: decision.stale_reason ?? `Shipped change (${opts.triggerRef}) appears to diverge from this rule.`,
      pageTitle: decision.page_title,
      pageUrl: decision.page_url,
      triggerRef: opts.triggerRef,
      triggerUrl: opts.triggerUrl,
    });

    const task = await createIssueTask({
      projectKey,
      summary,
      descriptionAdf,
      assigneeAccountId: ownership?.owner?.accountId,
    });
    created = true;
    log.info('stale.task.created', {
      decisionId: decision.id,
      taskKey: task.key,
      ownerAccountId: ownership?.owner?.accountId ?? '',
    });
    return { status: 'created', issueKey: task.key };
  } catch (e) {
    if (!created) await repo.deleteAuditById(claimId);
    throw e;
  }
}

export async function evaluateStalenessForIssue(
  issueKey: string,
): Promise<{ status: 'skipped' | 'clean' | 'marked'; count: number }> {
  const findings = await repo.listFindings('jira', issueKey);
  const conflicts = findings.filter(
    (f) => f.verdict === 'conflict' && (f.status === 'resolved' || f.status === 'open'),
  );
  if (conflicts.length === 0) return { status: 'skipped', count: 0 };

  const issue = await getIssue(issueKey);
  if (!issue) return { status: 'skipped', count: 0 };

  const allDecisions = await repo.listDecisions();
  const conflictIds = new Set(conflicts.map((f) => f.decision_id));
  const candidates = allDecisions.filter((d) => conflictIds.has(d.id) && (d.status ?? 'active') === 'active');
  if (candidates.length === 0) return { status: 'skipped', count: 0 };

  const settings = await getSettings();
  const change = `${issueText(issue)}\n\nReported conflicts:\n${conflicts
    .map((f) => `- [${f.decision_id}] (${f.status}): ${f.explanation}`)
    .join('\n')}`;

  const raw = StaleCheckResult.parse(
    await completeJson(
      settings.checkModel,
      STALE_SYSTEM,
      staleUser(
        'jira-done',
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

  const staleHits = vetStaleMatches(raw.results, candidates);
  if (staleHits.length === 0) return { status: 'clean', count: 0 };

  await repo.markDecisionsStale(staleHits.map((h) => ({ decisionId: h.decision.id, reason: h.reason })));
  const pageIds = new Set<string>();
  for (const hit of staleHits) {
    pageIds.add(hit.decision.page_id);
    await ensureStaleDecisionTask({ ...hit.decision, stale_reason: hit.reason }, { triggerRef: issueKey });
  }
  for (const pageId of pageIds) await syncPageByline(pageId);

  log.info('stale.issue.marked', { issueKey, count: staleHits.length });
  return { status: 'marked', count: staleHits.length };
}

export async function evaluateStalenessForPullRequest(input: {
  workspace: string;
  repoSlug: string;
  prId: number;
  mergeCommit?: string;
}): Promise<{ status: 'skipped' | 'clean' | 'marked'; count: number }> {
  const { workspace, repoSlug, prId } = input;
  const pr = await getPullRequest(workspace, repoSlug, prId);
  if (!pr) return { status: 'skipped', count: 0 };

  const targetId = `${workspace}/${repoSlug}#${prId}`;
  const [rawDiff, decisions, dismissals, prFindings] = await Promise.all([
    getPullRequestDiff(workspace, repoSlug, prId),
    repo.listDecisions(),
    repo.dismissalCounts(),
    repo.listFindings('bitbucket-pr', targetId),
  ]);

  const active = decisions.filter((d) => (d.status ?? 'active') === 'active');
  if (active.length === 0) return { status: 'skipped', count: 0 };

  const reduced = reduceDiff(rawDiff);
  const change = [
    `Merged Pull Request #${pr.id}: ${pr.title}`,
    pr.description,
    reduced.text,
    prFindings.length
      ? `Previous PR findings:\n${prFindings.map((f) => `- [${f.decision_id}] (${f.verdict}/${f.status}): ${f.explanation}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const candidates = selectCandidates(change, active, dismissals, 15);
  if (candidates.length === 0) return { status: 'skipped', count: 0 };

  const settings = await getSettings();
  const raw = StaleCheckResult.parse(
    await completeJson(
      settings.checkModel,
      STALE_SYSTEM,
      staleUser(
        'merged-pr',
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

  const staleHits = vetStaleMatches(raw.results, candidates);
  if (staleHits.length === 0) return { status: 'clean', count: 0 };

  await repo.markDecisionsStale(staleHits.map((h) => ({ decisionId: h.decision.id, reason: h.reason })));
  const jiraKeys = extractJiraKeys([pr.title, pr.sourceBranch, pr.description]);
  const projectKey = jiraKeys[0]?.split('-')[0];
  const pageIds = new Set<string>();
  for (const hit of staleHits) {
    pageIds.add(hit.decision.page_id);
    await ensureStaleDecisionTask(
      { ...hit.decision, stale_reason: hit.reason },
      { triggerRef: targetId, triggerUrl: pr.url, projectKey },
    );
  }
  for (const pageId of pageIds) await syncPageByline(pageId);

  log.info('stale.pr.marked', { targetId, count: staleHits.length });
  return { status: 'marked', count: staleHits.length };
}
