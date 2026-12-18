import type { InvocationError, AsyncEvent } from '@forge/events';
import { errMessage, log } from '../../lib/log';
import { indexPage } from '../../services/indexer';
import { retryFor } from './retry';

export async function indexPageConsumer(
  event: AsyncEvent<{ pageId: string; clearStale?: boolean }>,
): Promise<InvocationError | void> {
  const { pageId, clearStale } = event.body;
  try {
    const outcome = await indexPage(pageId, { clearStale });
    log.info('consumer.index', { pageId, ...outcome });
  } catch (e) {
    log.error('consumer.index.failed', { pageId, error: errMessage(e), retry: event.retryContext?.retryCount });
    return retryFor(e);
  }
}
