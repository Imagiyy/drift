import type { AsyncEvent, InvocationError } from '@forge/events';
import { errMessage, log } from '../../lib/log';
import { checkIssue, promptDecisionUpdateOnDone } from '../../services/issues';
import { retryFor } from './retry';

export type CheckIssueJob = {
  issueKey: string;
  mode?: 'check' | 'done-prompt';
  force?: boolean;
};

export async function checkIssueConsumer(event: AsyncEvent<CheckIssueJob>): Promise<InvocationError | void> {
  const { issueKey, mode, force } = event.body;
  try {
    if (mode === 'done-prompt') {
      const res = await promptDecisionUpdateOnDone(issueKey);
      log.info('consumer.check.done_prompt', { issueKey, ...res });
      return;
    }
    const outcome = await checkIssue(issueKey, { post: true, force });
    log.info('consumer.check', { issueKey, status: outcome.status });
  } catch (e) {
    log.error('consumer.check.failed', { issueKey, mode, error: errMessage(e), retry: event.retryContext?.retryCount });
    return retryFor(e);
  }
}
