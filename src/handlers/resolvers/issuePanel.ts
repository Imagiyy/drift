import { Queue } from '@forge/events';
import Resolver from '@forge/resolver';
import { getIssue } from '../../atlassian/jira';
import { CONFIG } from '../../config';
import * as repo from '../../db/repo';
import { errMessage, log } from '../../lib/log';
import { filterVisibleDecisionsForUser } from '../../services/visibility';

const checkQueue = new Queue({ key: CONFIG.queues.check });

export interface PanelFindingView {
  id: string;
  verdict: 'conflict' | 'risk';
  status: 'open' | 'dismissed' | 'resolved';
  confidence: number;
  decisionStatement: string;
  explanation: string;
  suggestion: string;
  sourceQuote: string;
  pageTitle: string;
  pageUrl: string;
  createdAt: string;
}

interface ResolverContext {
  accountId?: string;
  principal?: { accountId?: string };
  extension?: {
    issue?: { key?: string };
  };
}

function resolveIssueKey(payload: Record<string, unknown> | undefined, context: ResolverContext | undefined): string {
  const fromCtx = context?.extension?.issue?.key;
  const fromPayload = typeof payload?.issueKey === 'string' ? payload.issueKey : '';
  const key = (fromCtx || fromPayload).trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(key)) {
    throw new Error('Missing or invalid Jira issue key.');
  }
  return key;
}

async function assertCanViewIssue(issueKey: string): Promise<void> {
  // Use asUser() so a caller cannot read or mutate findings for an issue they cannot view.
  const issue = await getIssue(issueKey, true);
  if (!issue) throw new Error(`Issue ${issueKey} not found or not accessible.`);
}

export async function listIssueFindingsForUser(
  payload: Record<string, unknown> | undefined,
  context: ResolverContext | undefined,
): Promise<{
  issueKey: string;
  findings: PanelFindingView[];
  lastCheck?: { consideredCount: number; totalDecisions: number };
}> {
  const issueKey = resolveIssueKey(payload, context);
  await assertCanViewIssue(issueKey);
  const [findings, decisions, checkInfo] = await Promise.all([
    repo.listFindings('jira', issueKey),
    repo.listDecisions(2000, true),
    repo.getIssueCheckInfo(issueKey),
  ]);
  const citedIds = new Set(findings.map((f) => f.decision_id));
  const citedDecisions = decisions.filter((d) => citedIds.has(d.id));
  const visibleCited =
    citedDecisions.length > 0 ? await filterVisibleDecisionsForUser(citedDecisions, { allowRepo: true }) : [];
  const byId = new Map(visibleCited.map((d) => [d.id, d]));

  const visibleFindings = findings.filter((f) => byId.has(f.decision_id));

  return {
    issueKey,
    findings: visibleFindings.map((f) => {
      const d = byId.get(f.decision_id)!;
      return {
        id: f.id,
        verdict: f.verdict,
        status: f.status,
        confidence: f.confidence,
        decisionStatement: f.decision_statement,
        explanation: f.explanation,
        suggestion: f.suggestion,
        sourceQuote: d.source_quote,
        pageTitle: d.page_title,
        pageUrl: d.page_url,
        createdAt: f.created_at,
      };
    }),
    ...(checkInfo
      ? {
          lastCheck: {
            consideredCount: Number(checkInfo.considered_count ?? 0),
            totalDecisions: Number(checkInfo.total_decisions ?? 0),
          },
        }
      : {}),
  };
}

export async function updateFindingStatusForUser(
  payload: Record<string, unknown> | undefined,
  context: ResolverContext | undefined,
): Promise<{ ok: boolean; findingId: string; status: 'dismissed' | 'resolved' }> {
  const issueKey = resolveIssueKey(payload, context);
  await assertCanViewIssue(issueKey);

  const findingId = typeof payload?.findingId === 'string' ? payload.findingId.trim() : '';
  if (!findingId) throw new Error('Missing findingId.');
  const status = payload?.status === 'resolved' ? 'resolved' : 'dismissed';
  const actor = context?.accountId ?? context?.principal?.accountId ?? 'unknown';

  const existing = await repo.listFindings('jira', issueKey);
  if (!existing.some((f) => f.id === findingId)) {
    throw new Error(`Finding ${findingId} does not belong to ${issueKey}.`);
  }

  const ok = await repo.setFindingStatus(findingId, status, actor);
  if (ok) {
    await repo.insertAudit({
      actorAccountId: actor,
      action: `finding.${status}`,
      targetType: 'finding',
      targetId: findingId,
      details: { issueKey, via: 'issue-panel' },
    });
  }
  return { ok, findingId, status };
}

export async function triggerRecheckForUser(
  payload: Record<string, unknown> | undefined,
  context: ResolverContext | undefined,
): Promise<{ queued: true; issueKey: string }> {
  const issueKey = resolveIssueKey(payload, context);
  await assertCanViewIssue(issueKey);
  // Resolvers must stay fast: enqueue the check rather than calling the LLM inline.
  await checkQueue.push({ body: { issueKey, force: true }, concurrency: { key: 'check', limit: 3 } });
  log.info('panel.recheck.queued', { issueKey });
  return { queued: true, issueKey };
}

const resolver = new Resolver();

resolver.define('listFindings', async ({ payload, context }) => {
  try {
    return await listIssueFindingsForUser(payload as Record<string, unknown>, context as ResolverContext);
  } catch (e) {
    log.error('resolver.issuePanel.list.failed', { error: errMessage(e) });
    throw e;
  }
});

resolver.define('setFindingStatus', async ({ payload, context }) => {
  try {
    return await updateFindingStatusForUser(payload as Record<string, unknown>, context as ResolverContext);
  } catch (e) {
    log.error('resolver.issuePanel.status.failed', { error: errMessage(e) });
    throw e;
  }
});

resolver.define('recheck', async ({ payload, context }) => {
  try {
    return await triggerRecheckForUser(payload as Record<string, unknown>, context as ResolverContext);
  } catch (e) {
    log.error('resolver.issuePanel.recheck.failed', { error: errMessage(e) });
    throw e;
  }
});

export const issuePanelResolver = resolver.getDefinitions();
