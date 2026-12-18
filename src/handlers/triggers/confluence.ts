import { Queue } from '@forge/events';
import { CONFIG } from '../../config';
import type { PageEvent } from '../../types/events';

const indexQueue = new Queue({ key: CONFIG.queues.index });

// Keep LLM concurrency low so bursts (bulk page imports) stay under Forge LLM rate limits.
const INDEX_CONCURRENCY = { key: 'index', limit: 3 };

export async function enqueuePages(pageIds: string[]): Promise<number> {
  for (let i = 0; i < pageIds.length; i += 50) {
    await indexQueue.push(
      pageIds.slice(i, i + 50).map((pageId) => ({ body: { pageId }, concurrency: INDEX_CONCURRENCY })),
    );
  }
  return pageIds.length;
}

const FORCE_REINDEX_EVENTS = new Set([
  'avi:confluence:restored:page',
  'avi:confluence:unarchived:page',
  'avi:confluence:moved:page',
]);

export async function onPageEvent(event: PageEvent): Promise<void> {
  const pageId = event.content?.id;
  if (!pageId || event.content?.type !== 'page') return;
  const force = FORCE_REINDEX_EVENTS.has(event.eventType);
  // Small delay lets rapid successive saves coalesce into one (unchanged) re-index.
  await indexQueue.push({
    body: { pageId, ...(force ? { force: true } : {}) },
    delayInSeconds: 30,
    concurrency: INDEX_CONCURRENCY,
  });
}
