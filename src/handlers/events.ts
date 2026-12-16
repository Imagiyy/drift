import { InvocationError, InvocationErrorCode, Queue, type AsyncEvent } from '@forge/events';
import { CONFIG } from '../config';
import { runMigrations } from '../db/schema';
import { errMessage, log } from '../lib/log';
import { indexPage } from '../services/indexer';
import { checkIssue } from '../services/issues';

const indexQueue = new Queue({ key: CONFIG.queues.index });
const checkQueue = new Queue({ key: CONFIG.queues.check });
const migrationQueue = new Queue({ key: CONFIG.queues.migrations });

// Keep LLM concurrency low so bursts (bulk page imports) stay under Forge LLM rate limits.
const INDEX_CONCURRENCY = { key: 'index', limit: 3 };
const CHECK_CONCURRENCY = { key: 'check', limit: 3 };

export async function enqueuePages(pageIds: string[]): Promise<number> {
  for (let i = 0; i < pageIds.length; i += 50) {
    await indexQueue.push(
      pageIds.slice(i, i + 50).map((pageId) => ({ body: { pageId }, concurrency: INDEX_CONCURRENCY })),
    );
  }
  return pageIds.length;
}

/* ───────────── Triggers: thin, fast, just enqueue ───────────── */

export async function onLifecycle(): Promise<void> {
  await migrationQueue.push({ body: {} });
}

interface PageEvent {
  eventType: string;
  content?: { id?: string; type?: string };
}

export async function onPageEvent(event: PageEvent): Promise<void> {
  const pageId = event.content?.id;
  if (!pageId || event.content?.type !== 'page') return;
  // Small delay lets rapid successive saves coalesce into one (unchanged) re-index.
  await indexQueue.push({ body: { pageId }, delayInSeconds: 30, concurrency: INDEX_CONCURRENCY });
}

interface IssueEvent {
  eventType: string;
  issue?: { key?: string };
  changelog?: { items?: Array<{ field?: string; fieldId?: string }> };
}

const WATCHED_FIELDS = new Set(['summary', 'description', 'labels']);

export function issueEventNeedsCheck(event: IssueEvent): boolean {
  if (!event.issue?.key) return false;
  if (event.eventType === 'avi:jira:created:issue') return true;
  return (event.changelog?.items ?? []).some((i) => WATCHED_FIELDS.has(i.fieldId ?? i.field ?? ''));
}

export async function onIssueEvent(event: IssueEvent): Promise<void> {
  if (!issueEventNeedsCheck(event)) return;
  await checkQueue.push({ body: { issueKey: event.issue!.key! }, delayInSeconds: 20, concurrency: CHECK_CONCURRENCY });
}

/* ───────────── Consumers: the actual work, up to 15 min ───────────── */

/**
 * Forge retries a consumer when it *returns* an InvocationError. Rate limits
 * (429 from Forge LLM or REST) back off longer; other errors retry with the
 * platform's exponential backoff, capped at 4 retries by Forge.
 */
export function retryFor(e: unknown): InvocationError {
  const rateLimited = /\b429\b|RATE_LIMIT|TOKEN_LIMIT|USAGE_QUOTA/i.test(errMessage(e));
  return new InvocationError(
    rateLimited
      ? { retryAfter: 120, retryReason: InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED }
      : { retryAfter: 30, retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST },
  );
}

export async function runMigrationsConsumer(): Promise<void> {
  await runMigrations();
}

export async function indexPageConsumer(event: AsyncEvent<{ pageId: string }>): Promise<InvocationError | void> {
  const { pageId } = event.body;
  try {
    const outcome = await indexPage(pageId);
    log.info('consumer.index', { pageId, ...outcome });
  } catch (e) {
    log.error('consumer.index.failed', { pageId, error: errMessage(e), retry: event.retryContext?.retryCount });
    return retryFor(e);
  }
}

export async function checkIssueConsumer(event: AsyncEvent<{ issueKey: string }>): Promise<InvocationError | void> {
  const { issueKey } = event.body;
  try {
    const outcome = await checkIssue(issueKey, { post: true });
    log.info('consumer.check', { issueKey, status: outcome.status });
  } catch (e) {
    log.error('consumer.check.failed', { issueKey, error: errMessage(e), retry: event.retryContext?.retryCount });
    return retryFor(e);
  }
}
