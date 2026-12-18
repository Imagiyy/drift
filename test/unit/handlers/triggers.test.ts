import { describe, expect, it, vi } from 'vitest';
import { mergeCheck, onPullRequestEvent } from '../../../src/handlers/triggers/bitbucket';
import { enqueuePages, onPageEvent } from '../../../src/handlers/triggers/confluence';
import {
  isDoneTransitionEvent,
  isDriftAssignmentEvent,
  issueEventNeedsCheck,
  onIssueAssigned,
  onIssueEvent,
} from '../../../src/handlers/triggers/jira';
import { onLifecycle } from '../../../src/handlers/triggers/lifecycle';
import { makeEvent } from '../../helpers/factories';
import { mockPrepare, queuePushes } from '../../helpers/forgeMocks';

describe('Jira trigger filters', () => {
  it('checks creations and relevant edits only', () => {
    expect(
      issueEventNeedsCheck(makeEvent('issue', { eventType: 'avi:jira:created:issue', issue: { key: 'A-1' } })),
    ).toBe(true);
    expect(
      issueEventNeedsCheck(
        makeEvent('issue', {
          eventType: 'avi:jira:updated:issue',
          issue: { key: 'A-1' },
          changelog: { items: [{ field: 'status' }] },
        }),
      ),
    ).toBe(false);
    expect(
      issueEventNeedsCheck(
        makeEvent('issue', {
          eventType: 'avi:jira:updated:issue',
          issue: { key: 'A-1' },
          changelog: { items: [{ fieldId: 'description' }] },
        }),
      ),
    ).toBe(true);
  });

  it('detects Done status transitions and enqueues done-prompt and stale checks', async () => {
    const ev = makeEvent('issue', {
      eventType: 'avi:jira:updated:issue',
      issue: { key: 'PAY-9', fields: { status: { name: 'Done', statusCategory: { key: 'done' } } } },
      changelog: { items: [{ field: 'status', fromString: 'In Progress', toString: 'Done' }] },
    });
    expect(isDoneTransitionEvent(ev)).toBe(true);
    await onIssueEvent(ev);
    expect(queuePushes).toHaveLength(2);
    expect(queuePushes[0]?.queueKey).toBe('drift-check');
    expect(queuePushes[0]?.events[0]).toMatchObject({ body: { issueKey: 'PAY-9', mode: 'done-prompt' } });
    expect(queuePushes[1]?.queueKey).toBe('drift-stale');
    expect(queuePushes[1]?.events[0]).toMatchObject({ body: { kind: 'issue-done', issueKey: 'PAY-9' } });
  });

  it('detects Drift agent assignment without firing on unrelated automation bots', async () => {
    const driftAssign = makeEvent('issue', {
      eventType: 'avi:jira:assigned:issue',
      issue: { key: 'PAY-11', fields: { assignee: { accountId: 'bot-1', accountType: 'app', displayName: 'Drift' } } },
    });
    const otherBotAssign = makeEvent('issue', {
      eventType: 'avi:jira:assigned:issue',
      issue: {
        key: 'PAY-11',
        fields: { assignee: { accountId: 'bot-2', accountType: 'app', displayName: 'Jira Automation' } },
      },
    });
    const humanAssign = makeEvent('issue', {
      eventType: 'avi:jira:assigned:issue',
      issue: {
        key: 'PAY-11',
        fields: { assignee: { accountId: 'u-1', accountType: 'atlassian', displayName: 'Priya' } },
      },
    });
    const humanWithDriftName = makeEvent('issue', {
      eventType: 'avi:jira:assigned:issue',
      issue: {
        key: 'PAY-11',
        fields: { assignee: { accountId: 'u-2', accountType: 'atlassian', displayName: 'Drift Reviewer' } },
      },
    });
    expect(isDriftAssignmentEvent(driftAssign)).toBe(true);
    expect(isDriftAssignmentEvent(otherBotAssign)).toBe(false);
    expect(isDriftAssignmentEvent(humanAssign)).toBe(false);
    expect(isDriftAssignmentEvent(humanWithDriftName)).toBe(false);

    await onIssueAssigned(humanAssign);
    await onIssueAssigned(humanWithDriftName);
    await onIssueAssigned(otherBotAssign);
    expect(queuePushes).toHaveLength(0);
    await onIssueAssigned(driftAssign);
    expect(queuePushes).toHaveLength(1);
    expect(queuePushes[0]?.queueKey).toBe('drift-brief');
  });
});

describe('Confluence and lifecycle triggers', () => {
  it('enqueues migrations on lifecycle events', async () => {
    await onLifecycle();
    expect(queuePushes).toHaveLength(1);
    expect(queuePushes[0]?.queueKey).toBe('drift-migrations');
  });

  it('ignores non-page events and queues valid pages with debounce', async () => {
    await onPageEvent(makeEvent('page', { content: { id: 'p-1', type: 'blogpost' } }));
    await onPageEvent(makeEvent('page', { content: { type: 'page' } }));
    expect(queuePushes).toHaveLength(0);

    await onPageEvent(makeEvent('page', { content: { id: 'p-1', type: 'page' } }));
    expect(queuePushes).toHaveLength(1);
    expect(queuePushes[0]?.queueKey).toBe('drift-index');
    expect(queuePushes[0]?.events[0]).toMatchObject({ body: { pageId: 'p-1' }, delayInSeconds: 30 });

    await onPageEvent(
      makeEvent('page', { eventType: 'avi:confluence:restored:page', content: { id: 'p-2', type: 'page' } }),
    );
    await onPageEvent(
      makeEvent('page', { eventType: 'avi:confluence:archived:page', content: { id: 'p-3', type: 'page' } }),
    );
    expect(queuePushes[1]?.events[0]).toMatchObject({ body: { pageId: 'p-2', force: true } });
    expect(queuePushes[2]?.events[0]).toMatchObject({ body: { pageId: 'p-3' } });
    expect((queuePushes[2]?.events[0] as { body: { force?: boolean } }).body.force).toBeUndefined();
  });

  it('batches enqueuePages into chunks of 50', async () => {
    const ids = Array.from({ length: 105 }, (_, i) => `p-${i}`);
    const count = await enqueuePages(ids);
    expect(count).toBe(105);
    expect(queuePushes).toHaveLength(3);
    expect(queuePushes[0]?.events).toHaveLength(50);
    expect(queuePushes[2]?.events).toHaveLength(5);
  });
});

describe('Bitbucket PR triggers and merge check', () => {
  it('enqueues created/updated PR events into drift-pr and ignores selfGenerated events', async () => {
    await onPullRequestEvent({
      eventType: 'avi:bitbucket:created:pullrequest',
      selfGenerated: true,
      workspace: { slug: 'ws' },
      repository: { slug: 'lumen-payments' },
      pullrequest: { id: 1 },
    });
    expect(queuePushes).toHaveLength(0);

    await onPullRequestEvent({
      eventType: 'avi:bitbucket:updated:pullrequest',
      workspace: { slug: 'ws' },
      repository: { slug: 'lumen-payments' },
      pullrequest: { id: 4 },
    });
    expect(queuePushes).toHaveLength(1);
    expect(queuePushes[0]?.queueKey).toBe('drift-pr');
    expect(queuePushes[0]?.events[0]).toMatchObject({
      body: { workspace: 'ws', repoSlug: 'lumen-payments', prId: 4 },
      delayInSeconds: 10,
    });

    await onPullRequestEvent({
      eventType: 'avi:bitbucket:fulfilled:pullrequest',
      workspace: { slug: 'ws' },
      repository: { slug: 'lumen-payments' },
      pullrequest: { id: 4, mergeCommit: { hash: 'deadbeef' } },
    });
    expect(queuePushes).toHaveLength(2);
    expect(queuePushes[1]?.queueKey).toBe('drift-stale');
    expect(queuePushes[1]?.events[0]).toMatchObject({
      body: { kind: 'pr-merged', workspace: 'ws', repoSlug: 'lumen-payments', prId: 4, mergeCommit: 'deadbeef' },
    });
  });

  it('evaluates bitbucket:mergeCheck using open conflict rows and prefers UUID refs consistently', async () => {
    const boundCalls: unknown[][] = [];
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () =>
          query.includes('FROM findings')
            ? {
                rows: [{ status: 'open', verdict: 'conflict', decision_statement: 'No direct Ledger calls' }],
              }
            : { rows: [] },
        ),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          boundCalls.push(args);
          return bound;
        }),
        execute: bound.execute,
      };
    });

    const res = await mergeCheck({
      workspace: { slug: 'ws' },
      repository: { slug: 'lumen-payments' },
      pullrequest: { id: 4 },
    });
    expect(res.success).toBe(false);
    expect(res.message).toContain('1 open decision conflict');

    const resUuid = await mergeCheck({
      workspace: { uuid: '{ws-uuid}', slug: 'ws' },
      repository: { uuid: '{repo-uuid}', slug: 'lumen-payments' },
      pullRequest: { id: 9 },
    } as never);
    expect(resUuid.success).toBe(false);
    expect(boundCalls.some((args) => args.includes('{ws-uuid}/{repo-uuid}#9'))).toBe(true);
  });
});
