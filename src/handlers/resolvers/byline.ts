import { Queue } from '@forge/events';
import Resolver from '@forge/resolver';
import { canViewPageAsUser } from '../../atlassian/confluence';
import { CONFIG } from '../../config';
import * as repo from '../../db/repo';
import { errMessage, log } from '../../lib/log';
import { resolvePageOwnership } from '../../services/ownership';
import type { DecisionStatus } from '../../types/decision';

const indexQueue = new Queue({ key: CONFIG.queues.index });

export interface BylineDecisionView {
  id: string;
  statement: string;
  rationale: string;
  scope: string;
  quote: string;
  status: DecisionStatus;
  staleReason?: string;
}

export interface BylineResponse {
  pageId: string;
  ownerName?: string;
  ownerAccountId?: string;
  teamName?: string;
  decisions: BylineDecisionView[];
}

interface BylineResolverContext {
  extension?: {
    content?: { id?: string };
    contentId?: string;
  };
}

function resolvePageId(
  payload: Record<string, unknown> | undefined,
  context: BylineResolverContext | undefined,
): string {
  const fromCtx = context?.extension?.content?.id ?? context?.extension?.contentId;
  const fromPayload = typeof payload?.pageId === 'string' ? payload.pageId : '';
  const id = (fromCtx || fromPayload).trim();
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
    throw new Error('Missing or invalid Confluence pageId.');
  }
  return id;
}

export async function listBylineDecisionsForUser(
  payload: Record<string, unknown> | undefined,
  context: BylineResolverContext | undefined,
): Promise<BylineResponse> {
  const pageId = resolvePageId(payload, context);
  const allowed = await canViewPageAsUser(pageId);
  if (!allowed) throw new Error(`Page ${pageId} not found or not accessible.`);

  const [rows, ownership] = await Promise.all([
    repo.listPageDecisions(pageId, true),
    resolvePageOwnership(pageId, { useTwg: true }),
  ]);

  return {
    pageId,
    ownerName: ownership?.owner?.displayName,
    ownerAccountId: ownership?.owner?.accountId,
    teamName: ownership?.team?.name,
    decisions: rows.map((r) => ({
      id: r.id,
      statement: r.statement,
      rationale: r.rationale,
      scope: r.scope,
      quote: r.source_quote,
      status: r.status ?? 'active',
      staleReason: r.stale_reason ?? undefined,
    })),
  };
}

export async function triggerPageReindexForUser(
  payload: Record<string, unknown> | undefined,
  context: BylineResolverContext | undefined,
): Promise<{ queued: true; pageId: string }> {
  const pageId = resolvePageId(payload, context);
  const allowed = await canViewPageAsUser(pageId);
  if (!allowed) throw new Error(`Page ${pageId} not found or not accessible.`);

  const clearStale = Boolean(payload?.clearStale);
  await indexQueue.push({ body: { pageId, clearStale, force: true }, concurrency: { key: 'index', limit: 3 } });
  log.info('byline.reindex.queued', { pageId, clearStale });
  return { queued: true, pageId };
}

const resolver = new Resolver();

resolver.define('listPageDecisions', async ({ payload, context }) => {
  try {
    return await listBylineDecisionsForUser(payload as Record<string, unknown>, context as BylineResolverContext);
  } catch (e) {
    log.error('resolver.byline.list.failed', { error: errMessage(e) });
    throw e;
  }
});

resolver.define('reindexPage', async ({ payload, context }) => {
  try {
    return await triggerPageReindexForUser(payload as Record<string, unknown>, context as BylineResolverContext);
  } catch (e) {
    log.error('resolver.byline.reindex.failed', { error: errMessage(e) });
    throw e;
  }
});

export const bylineResolver = resolver.getDefinitions();
