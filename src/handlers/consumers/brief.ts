import type { AsyncEvent, InvocationError } from '@forge/events';
import { errMessage, log } from '../../lib/log';
import { generateIssueBrief } from '../../services/brief';
import { retryFor } from './retry';

export async function briefConsumer(event: AsyncEvent<{ issueKey: string }>): Promise<InvocationError | void> {
  const { issueKey } = event.body;
  try {
    const outcome = await generateIssueBrief(issueKey, { post: true });
    log.info('consumer.brief', { issueKey, status: outcome.status });
  } catch (e) {
    log.error('consumer.brief.failed', { issueKey, error: errMessage(e), retry: event.retryContext?.retryCount });
    return retryFor(e);
  }
}
