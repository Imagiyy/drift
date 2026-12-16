import { describe, expect, it } from 'vitest';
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
import { queuePushes } from '../../helpers/forgeMocks';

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

  it('detects Done status transitions and enqueues done-prompt check', async () => {
    const ev = makeEvent('issue', {
      eventType: 'avi:jira:updated:issue',
      issue: { key: 'PAY-9', fields: { status: { name: 'Done', statusCategory: { key: 'done' } } } },
      changelog: { items: [{ field: 'status', fromString: 'In Progress', toString: 'Done' }] },
    });
    expect(isDoneTransitionEvent(ev)).toBe(true);
    await onIssueEvent(ev);
    expect(queuePushes).toHaveLength(1);
    expect(queuePushes[0]?.queueKey).toBe('drift-check');
    expect(queuePushes[0]?.events[0]).toMatchObject({ body: { issueKey: 'PAY-9', mode: 'done-prompt' } });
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
    expect(isDriftAssignmentEvent(driftAssign)).toBe(true);
    expect(isDriftAssignmentEvent(otherBotAssign)).toBe(false);
    expect(isDriftAssignmentEvent(humanAssign)).toBe(false);

    await onIssueAssigned(humanAssign);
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
