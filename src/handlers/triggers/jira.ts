import { Queue } from '@forge/events';
import { CONFIG } from '../../config';
import type { IssueEvent } from '../../types/events';

const checkQueue = new Queue({ key: CONFIG.queues.check });
const briefQueue = new Queue({ key: CONFIG.queues.brief });
const staleQueue = new Queue({ key: CONFIG.queues.stale });

// Keep LLM concurrency low so bursts stay under Forge LLM rate limits.
const CHECK_CONCURRENCY = { key: 'check', limit: 3 };
const BRIEF_CONCURRENCY = { key: 'brief', limit: 2 };
const STALE_CONCURRENCY = { key: 'stale', limit: 2 };
const WATCHED_FIELDS = new Set(['summary', 'description', 'labels']);

export function issueEventNeedsCheck(event: IssueEvent): boolean {
  if (!event.issue?.key) return false;
  if (event.eventType === 'avi:jira:created:issue') return true;
  return (event.changelog?.items ?? []).some((i) => WATCHED_FIELDS.has(i.fieldId ?? i.field ?? ''));
}

export function isDoneTransitionEvent(event: IssueEvent): boolean {
  if (!event.issue?.key || event.eventType !== 'avi:jira:updated:issue') return false;
  const items = event.changelog?.items ?? [];
  const statusChange = items.find((i) => (i.fieldId ?? i.field) === 'status');
  if (!statusChange) return false;
  const toText = typeof statusChange.toString === 'string' ? statusChange.toString : '';
  const statusName = toText || event.issue.fields?.status?.name || '';
  const category = event.issue.fields?.status?.statusCategory?.key ?? '';
  return category.toLowerCase() === 'done' || /^done$/i.test(statusName.trim());
}

export function isDriftAssignmentEvent(event: IssueEvent): boolean {
  if (!event.issue?.key || event.eventType !== 'avi:jira:assigned:issue') return false;
  const assignee = event.issue.fields?.assignee;
  if (!assignee || assignee.accountType !== 'app') return false;
  const configuredAgentId = process.env.DRIFT_AGENT_ACCOUNT_ID?.trim();
  if (configuredAgentId && assignee.accountId === configuredAgentId) return true;
  // Set DRIFT_AGENT_ACCOUNT_ID in production. The exact-name fallback avoids matching
  // unrelated apps whose display name merely contains the word "drift".
  return (assignee.displayName ?? '').trim().toLowerCase() === 'drift';
}

export async function onIssueEvent(event: IssueEvent): Promise<void> {
  const issueKey = event.issue?.key;
  if (!issueKey) return;
  if (issueEventNeedsCheck(event)) {
    await checkQueue.push({ body: { issueKey }, delayInSeconds: 20, concurrency: CHECK_CONCURRENCY });
  }
  if (isDoneTransitionEvent(event)) {
    await checkQueue.push({
      body: { issueKey, mode: 'done-prompt' },
      delayInSeconds: 10,
      concurrency: CHECK_CONCURRENCY,
    });
    await staleQueue.push({
      body: { kind: 'issue-done', issueKey },
      delayInSeconds: 20,
      concurrency: STALE_CONCURRENCY,
    });
  }
}

export async function onIssueAssigned(event: IssueEvent): Promise<void> {
  const issueKey = event.issue?.key;
  if (!issueKey || !isDriftAssignmentEvent(event)) return;
  await briefQueue.push({ body: { issueKey }, delayInSeconds: 5, concurrency: BRIEF_CONCURRENCY });
}
