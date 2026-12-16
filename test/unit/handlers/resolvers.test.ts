import { describe, expect, it, vi } from 'vitest';
import {
  listIssueFindingsForUser,
  triggerRecheckForUser,
  updateFindingStatusForUser,
} from '../../../src/handlers/resolvers/issuePanel';
import { makeDecision, makeFinding } from '../../helpers/factories';
import { mockPrepare, mockRequestJira, queuePushes } from '../../helpers/forgeMocks';

describe('issuePanel resolver authorization and actions', () => {
  it('blocks users who cannot view the Jira issue via asUser()', async () => {
    mockRequestJira.mockResolvedValueOnce({ ok: false, status: 404 });
    await expect(
      listIssueFindingsForUser({}, { extension: { issue: { key: 'SECRET-1' } }, accountId: 'u-1' }),
    ).rejects.toThrow(/not found or not accessible/);
  });

  it('lists enriched findings, updates status with audit row, and queues recheck without calling LLM', async () => {
    const f1 = makeFinding({ id: 'f-1', target_id: 'PAY-5', decision_id: 'd-1' });
    const d1 = makeDecision({
      id: 'd-1',
      source_quote: 'Billing must never call ledger directly',
      page_title: 'ADR-004',
    });

    mockRequestJira.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        key: 'PAY-5',
        fields: {
          summary: 'Test',
          description: null,
          issuetype: { name: 'Task' },
          status: { name: 'To Do' },
          labels: [],
        },
      }),
    });

    const auditCalls: unknown[][] = [];
    mockPrepare.mockImplementation((query?: string) => {
      const bound = {
        execute: vi.fn(async () => {
          if (query?.includes('FROM findings')) return { rows: [f1] };
          if (query?.includes('FROM decisions')) return { rows: [d1] };
          if (query?.includes('UPDATE findings')) return { rows: { affectedRows: 1 } };
          return { rows: [] };
        }),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          if (query?.includes('INSERT INTO audit')) auditCalls.push(args);
          return bound;
        }),
        execute: bound.execute,
      };
    });

    const listed = await listIssueFindingsForUser({}, { extension: { issue: { key: 'PAY-5' } }, accountId: 'u-1' });
    expect(listed.findings).toHaveLength(1);
    expect(listed.findings[0]?.pageTitle).toBe('ADR-004');

    const updated = await updateFindingStatusForUser(
      { findingId: 'f-1', status: 'dismissed' },
      { extension: { issue: { key: 'PAY-5' } }, accountId: 'u-1' },
    );
    expect(updated).toEqual({ ok: true, findingId: 'f-1', status: 'dismissed' });
    expect(auditCalls.some((a) => a.includes('finding.dismissed') && a.includes('u-1'))).toBe(true);

    const queued = await triggerRecheckForUser({}, { extension: { issue: { key: 'PAY-5' } }, accountId: 'u-1' });
    expect(queued).toEqual({ queued: true, issueKey: 'PAY-5' });
    expect(queuePushes).toHaveLength(1);
    expect(queuePushes[0]?.queueKey).toBe('drift-check');
  });

  it('rejects cross-issue finding mutations and invalid issue keys', async () => {
    await expect(listIssueFindingsForUser({ issueKey: 'invalid' }, { accountId: 'u-1' })).rejects.toThrow(
      /Missing or invalid Jira issue key/,
    );

    mockRequestJira.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        key: 'PAY-5',
        fields: {
          summary: 'Test',
          description: null,
          issuetype: { name: 'Task' },
          status: { name: 'To Do' },
          labels: [],
        },
      }),
    });
    mockPrepare.mockImplementation(() => {
      const bound = { execute: vi.fn(async () => ({ rows: [] })) };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    await expect(
      updateFindingStatusForUser(
        { findingId: 'finding-from-other-issue', status: 'dismissed' },
        { extension: { issue: { key: 'PAY-5' } }, accountId: 'u-1' },
      ),
    ).rejects.toThrow(/does not belong to PAY-5/);
  });
});
