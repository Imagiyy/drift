import { Queue } from '@forge/events';
import { CONFIG } from '../../config';
import { errMessage, log } from '../../lib/log';
import { evaluateMergeCheck } from '../../services/pullRequests';
import type { MergeCheckEvent, PullRequestEvent } from '../../types/events';

const prQueue = new Queue({ key: CONFIG.queues.pr });
const staleQueue = new Queue({ key: CONFIG.queues.stale });
const PR_CONCURRENCY = { key: 'pr', limit: 2 };
const STALE_CONCURRENCY = { key: 'stale', limit: 2 };

export function parsePullRequestRef(event: PullRequestEvent):
  | {
      workspace: string;
      repoSlug: string;
      prId: number;
    }
  | undefined {
  // Prefer canonical Bitbucket UUIDs when present so trigger events and `bitbucket:mergeCheck`
  // compute identical `target_id` keys even if a mergeCheck payload omits workspace/repo slugs.
  const workspace = event.workspace?.uuid || event.workspace?.slug || '';
  const repoSlug = event.repository?.uuid || event.repository?.slug || '';
  const prId = event.pullrequest?.id;
  if (!workspace || !repoSlug || typeof prId !== 'number' || !Number.isInteger(prId) || prId <= 0) {
    return undefined;
  }
  return { workspace, repoSlug, prId };
}

export async function onPullRequestEvent(event: PullRequestEvent): Promise<void> {
  if (event.selfGenerated) return;
  const ref = parsePullRequestRef(event);
  if (!ref) return;

  if (
    event.eventType === 'avi:bitbucket:created:pullrequest' ||
    event.eventType === 'avi:bitbucket:updated:pullrequest'
  ) {
    await prQueue.push({
      body: { ...ref, eventType: event.eventType },
      delayInSeconds: 10,
      concurrency: PR_CONCURRENCY,
    });
    log.info('trigger.pr.queued', { ...ref, eventType: event.eventType });
    return;
  }

  if (event.eventType === 'avi:bitbucket:fulfilled:pullrequest') {
    const mergeCommit = event.pullrequest?.mergeCommit?.hash ?? '';
    await staleQueue.push({
      body: { kind: 'pr-merged', ...ref, mergeCommit },
      delayInSeconds: 10,
      concurrency: STALE_CONCURRENCY,
    });
    log.info('trigger.pr.fulfilled', { ...ref, mergeCommit });
  }
}

/** Bitbucket `bitbucket:mergeCheck` handler: fast SQL read, never calls the LLM. */
export async function mergeCheck(event: MergeCheckEvent): Promise<{ success: boolean; message: string }> {
  const workspace = event.workspace?.uuid || event.workspace?.slug || '';
  const repoSlug = event.repository?.uuid || event.repository?.slug || '';
  const prId = event.pullrequest?.id ?? (event as { pullRequest?: { id?: number } }).pullRequest?.id;
  if (!workspace || !repoSlug || typeof prId !== 'number' || prId <= 0) {
    return { success: true, message: 'Drift: skipped merge check (missing PR context).' };
  }

  try {
    return await evaluateMergeCheck(workspace, repoSlug, prId);
  } catch (e) {
    log.error('merge_check.failed', { workspace, repoSlug, prId, error: errMessage(e) });
    return { success: true, message: 'Drift: merge check unavailable; check logs.' };
  }
}
