import type { InvocationError, AsyncEvent } from '@forge/events';
import { errMessage, log } from '../../lib/log';
import { checkIssue } from '../../services/issues';
import { retryFor } from './retry';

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
