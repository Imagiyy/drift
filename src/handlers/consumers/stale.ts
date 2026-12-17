import type { AsyncEvent, InvocationError } from '@forge/events';
import { errMessage, log } from '../../lib/log';
import { evaluateStalenessForIssue, evaluateStalenessForPullRequest } from '../../services/staleness';
import { retryFor } from './retry';

export type StaleJob =
  | { kind: 'issue-done'; issueKey: string }
  | { kind: 'pr-merged'; workspace: string; repoSlug: string; prId: number; mergeCommit?: string };

export async function staleConsumer(event: AsyncEvent<StaleJob>): Promise<InvocationError | void> {
  const job = event.body;
  try {
    if (job.kind === 'issue-done') {
      const res = await evaluateStalenessForIssue(job.issueKey);
      log.info('consumer.stale.issue', { issueKey: job.issueKey, ...res });
      return;
    }
    const res = await evaluateStalenessForPullRequest(job);
    log.info('consumer.stale.pr', { workspace: job.workspace, repoSlug: job.repoSlug, prId: job.prId, ...res });
  } catch (e) {
    log.error('consumer.stale.failed', { kind: job.kind, error: errMessage(e), retry: event.retryContext?.retryCount });
    return retryFor(e);
  }
}
