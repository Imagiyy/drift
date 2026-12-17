import type { AsyncEvent, InvocationError } from '@forge/events';
import { errMessage, log } from '../../lib/log';
import { checkPullRequest } from '../../services/pullRequests';
import { retryFor } from './retry';

export type CheckPullRequestJob = {
  workspace: string;
  repoSlug: string;
  prId: number;
  force?: boolean;
};

export async function checkPullRequestConsumer(
  event: AsyncEvent<CheckPullRequestJob>,
): Promise<InvocationError | void> {
  const { workspace, repoSlug, prId, force } = event.body;
  try {
    const outcome = await checkPullRequest({ workspace, repoSlug, prId, post: true, force });
    log.info('consumer.pr.checked', { workspace, repoSlug, prId, status: outcome.status });
  } catch (e) {
    log.error('consumer.pr.failed', {
      workspace,
      repoSlug,
      prId,
      error: errMessage(e),
      retry: event.retryContext?.retryCount,
    });
    return retryFor(e);
  }
}

