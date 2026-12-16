import { describe, expect, it } from 'vitest';
import { issueEventNeedsCheck } from '../../../src/handlers/triggers/jira';
import { makeEvent } from '../../helpers/factories';

describe('issueEventNeedsCheck', () => {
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
});
