import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkChangeAction } from '../../../src/handlers/actions/checkChange';
import { checkIssueAction } from '../../../src/handlers/actions/checkIssue';
import { contextBriefAction } from '../../../src/handlers/actions/contextBrief';
import { dismissFinding } from '../../../src/handlers/actions/dismissFinding';
import { findDecisions } from '../../../src/handlers/actions/findDecisions';
import { indexSpace } from '../../../src/handlers/actions/indexSpace';
import { driftStatus } from '../../../src/handlers/actions/status';
import { resetSettingsCache } from '../../../src/services/settings';
import { makeDecision } from '../../helpers/factories';
import {
  mockChat,
  mockExecuteRaw,
  mockPrepare,
  mockRequestConfluence,
  mockRequestJira,
  queuePushes,
} from '../../helpers/forgeMocks';

describe('Rovo and MCP action handlers', () => {
  beforeEach(() => {
    resetSettingsCache();
  });

  it('findDecisions returns note when empty and ranked results when indexed', async () => {
    const empty = await findDecisions({ query: 'postgres' });
    expect(empty).toMatchObject({ decisions: [] });

    const d1 = makeDecision({ id: 'd-1', statement: 'Use PostgreSQL for billing data' });
    mockPrepare.mockImplementation((query?: string) => {
      const bound = {
        execute: vi.fn(async () => (query?.includes('FROM decisions') ? { rows: [d1] } : { rows: [] })),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const found = (await findDecisions({ query: 'PostgreSQL billing' })) as { decisions: Array<{ id: string }> };
    expect(found.decisions).toHaveLength(1);
    expect(found.decisions[0]?.id).toBe('d-1');
  });

  it('checkChangeAction validates input length and formats verdict', async () => {
    expect(await checkChangeAction({ change: 'too short' })).toEqual({
      error: 'Provide the change to check (a diff, plan, or description).',
    });

    const d1 = makeDecision({ id: 'd-1', statement: 'New services must not introduce MongoDB' });
    mockExecuteRaw.mockResolvedValue({ rows: [] });
    mockPrepare.mockImplementation((query?: string) => {
      const bound = {
        execute: vi.fn(async () => (query?.includes('FROM decisions') ? { rows: [d1] } : { rows: [] })),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });
    mockChat.mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: JSON.stringify({
              findings: [{ decision_id: 'd-1', verdict: 'conflict', explanation: 'Adds MongoDB.', confidence: 0.9 }],
            }),
          },
        },
      ],
      usage: { total_tokens: 50 },
    });

    const res = await checkChangeAction({
      kind: 'plan',
      change: 'Add MongoDB dependency for onboarding service storage',
    });
    expect(res).toMatchObject({ verdict: 'conflicts', checkedAgainst: '1 of 1 recorded decisions' });
  });

  it('checkIssueAction and contextBriefAction validate keys and respect asUser visibility', async () => {
    expect(await checkIssueAction({ issueKey: 'bad' })).toEqual({ error: '"BAD" is not a valid issue key.' });
    expect(await contextBriefAction({ issueKey: '123' })).toEqual({ error: '"123" is not a valid issue key.' });

    mockRequestJira.mockResolvedValue({ ok: false, status: 404 });
    const hiddenCheck = await checkIssueAction({ issueKey: 'SEC-99' });
    expect(hiddenCheck).toMatchObject({ issueKey: 'SEC-99', status: 'skipped', previouslyReported: [] });

    const hiddenBrief = await contextBriefAction({ issueKey: 'SEC-99' });
    expect(hiddenBrief).toMatchObject({ status: 'skipped', reason: 'issue not found or not visible' });
  });

  it('indexSpace validates spaceKey and enqueues Confluence pages', async () => {
    expect(await indexSpace({ spaceKey: '' })).toEqual({ error: 'Provide a Confluence space key.' });

    mockRequestConfluence
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ results: [{ id: 'sp-1' }] }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ results: [{ id: 'p-1' }, { id: 'p-2' }] }),
      });

    const res = await indexSpace({ spaceKey: 'ENG' });
    expect(res).toMatchObject({ spaceKey: 'ENG', queuedPages: 2 });
    expect(queuePushes).toHaveLength(1);
    expect(queuePushes[0]?.events).toHaveLength(2);
  });

  it('driftStatus returns stats and safely catches errors', async () => {
    mockExecuteRaw
      .mockResolvedValueOnce({ rows: [{ n: 7 }] })
      .mockResolvedValueOnce({ rows: [{ n: 26 }] })
      .mockResolvedValueOnce({ rows: [{ n: 6 }] });
    expect(await driftStatus()).toEqual({ pages: 7, decisions: 26, openFindings: 6 });

    mockExecuteRaw.mockRejectedValueOnce(new Error('DB offline'));
    expect(await driftStatus()).toEqual({ error: 'DB offline' });
  });

  it('dismissFinding checks Jira issue visibility, updates status, and writes an audit row', async () => {
    const boundCalls: unknown[][] = [];
    mockRequestJira.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ key: 'PAY-1', fields: { summary: 'Test' } }),
    });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('SELECT * FROM findings WHERE id = ?')) {
            return { rows: [{ id: 'f-1', target_type: 'jira', target_id: 'PAY-1' }] };
          }
          if (query.includes('UPDATE findings')) return { rows: { affectedRows: 1 } };
          return { rows: [] };
        }),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          boundCalls.push(args);
          return bound;
        }),
        execute: bound.execute,
      };
    });

    const res = await dismissFinding(
      { findingId: 'f-1', resolution: 'resolved' },
      { principal: { accountId: 'u-42' } },
    );
    expect(res).toMatchObject({ findingId: 'f-1', status: 'resolved' });
    expect(boundCalls.some((args) => args.includes('finding.resolved') && args.includes('u-42'))).toBe(true);
  });

  it('dismissFinding refuses to mutate findings for Jira issues the user cannot view', async () => {
    mockRequestJira.mockResolvedValueOnce({ ok: false, status: 404 });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () =>
          query.includes('SELECT * FROM findings WHERE id = ?')
            ? { rows: [{ id: 'f-secret', target_type: 'jira', target_id: 'SEC-1' }] }
            : { rows: [] },
        ),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const res = await dismissFinding({ findingId: 'f-secret' }, { accountId: 'u-42' });
    expect(res).toEqual({ error: 'No finding with id f-secret.' });
  });

  it('dismissFinding returns an error when missing without writing audit', async () => {
    const boundCalls: unknown[][] = [];
    mockPrepare.mockImplementation(() => {
      const bound = {
        execute: vi.fn(async () => ({ rows: [] })),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          boundCalls.push(args);
          return bound;
        }),
        execute: bound.execute,
      };
    });

    const res = await dismissFinding({ findingId: 'missing' }, { accountId: 'u-42' });
    expect(res).toEqual({ error: 'No finding with id missing.' });
    expect(boundCalls).toHaveLength(1);
  });
});
