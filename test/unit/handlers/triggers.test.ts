import { describe, expect, it } from 'vitest';
import {
  isDoneTransitionEvent,
  isDriftAssignmentEvent,
  issueEventNeedsCheck,
  onIssueAssigned,
  onIssueEvent,
} from '../../../src/handlers/triggers/jira';
import { makeEvent } from '../../helpers/factories';
import { queuePushes } from '../../helpers/forgeMocks';

describe('Jira trigger filters', () => {
  it('checks creations and relevant edits only', () => {
    expect(issueEventNeedsCheck(makeEvent('issue', { eventType: 'avi:jira:created:issue', issue: { key: 'A-1' } }))).toBe(true);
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

  it('detects Drift agent assignment and enqueues drift-brief', async () => {
    const driftAssign = makeEvent('issue', {
      eventType: 'avi:jira:assigned:issue',
      issue: { key: 'PAY-11', fields: { assignee: { accountId: 'bot-1', accountType: 'app', displayName: 'Drift' } } },
    });
    const humanAssign = makeEvent('issue', {
      eventType: 'avi:jira:assigned:issue',
      issue: { key: 'PAY-11', fields: { assignee: { accountId: 'u-1', accountType: 'atlassian', displayName: 'Priya' } } },
    });
    expect(isDriftAssignmentEvent(driftAssign)).toBe(true);
    expect(isDriftAssignmentEvent(humanAssign)).toBe(false);

    await onIssueAssigned(humanAssign);
    expect(queuePushes).toHaveLength(0);
    await onIssueAssigned(driftAssign);
    expect(queuePushes).toHaveLength(1);
    expect(queuePushes[0]?.queueKey).toBe('drift-brief');
  });
});
