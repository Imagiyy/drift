import { Queue } from '@forge/events';
import { CONFIG } from '../../config';
import type { IssueEvent } from '../../types/events';

const checkQueue = new Queue({ key: CONFIG.queues.check });

// Keep LLM concurrency low so bursts stay under Forge LLM rate limits.
const CHECK_CONCURRENCY = { key: 'check', limit: 3 };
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
