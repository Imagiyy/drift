import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkChangeAction } from '../../../src/handlers/actions/checkChange';
import { checkIssueAction } from '../../../src/handlers/actions/checkIssue';
import { contextBriefAction } from '../../../src/handlers/actions/contextBrief';
import { dismissFinding } from '../../../src/handlers/actions/dismissFinding';
import { explainWhy } from '../../../src/handlers/actions/explainWhy';
import { findDecisions } from '../../../src/handlers/actions/findDecisions';
import { getContext } from '../../../src/handlers/actions/getContext';
import { indexSpace } from '../../../src/handlers/actions/indexSpace';
import { driftStatus } from '../../../src/handlers/actions/status';
import { decisionBridge } from '../../../src/handlers/webtriggers/decisionBridge';
import { signHmacPayload } from '../../../src/lib/hmac';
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

    const d1 = makeDecision({ id: 'd-1', statement: 'Use PostgreSQL for billing data', space_key: 'ENG' });
    const dSecret = makeDecision({ id: 'd-sec', statement: 'PostgreSQL secret treasury rule', space_key: 'SEC' });
    mockRequestConfluence.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ results: [{ key: 'ENG' }] }),
    });
    mockPrepare.mockImplementation((query?: string) => {
      const bound = {
        execute: vi.fn(async () => (query?.includes('FROM decisions') ? { rows: [d1, dSecret] } : { rows: [] })),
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

  it('driftStatus returns stats with health breakdown and safely catches errors', async () => {
    mockExecuteRaw
      .mockResolvedValueOnce({ rows: [{ n: 7 }] })
      .mockResolvedValueOnce({ rows: [{ status: 'active', n: 26 }] })
      .mockResolvedValueOnce({ rows: [{ status: 'open', verdict: 'conflict', n: 6 }] })
      .mockResolvedValueOnce({ rows: [{ decision_id: 'd-1', status: 'open', n: 6 }] });
    mockPrepare.mockImplementation(() => {
      const bound = { execute: vi.fn(async () => ({ rows: [] })) };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    expect(await driftStatus()).toMatchObject({
      pages: 7,
      decisions: 26,
      openFindings: 6,
      health: {
        activeDecisions: 26,
        staleDecisions: 0,
        openConflicts: 6,
        commentMode: 'comment',
      },
    });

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

  it('getContext ranks path decisions and filters restricted Jira issue findings via asUser', async () => {
    expect(await getContext({ target: '' })).toEqual({
      error: 'Provide a file path, module name, Jira issue key, or topic.',
    });

    const dec = makeDecision({
      id: 'd-billing',
      statement: 'Billing must not call Ledger HTTP',
      tags: 'billing,ledger',
    });
    mockRequestJira.mockResolvedValueOnce({ ok: false, status: 404 });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('FROM decisions')) return { rows: [dec] };
          if (query.includes('FROM findings')) {
            return {
              rows: [
                {
                  id: 'f-pr',
                  target_type: 'bitbucket-pr',
                  target_id: 'ws/lumen-payments#7',
                  decision_id: 'd-billing',
                  verdict: 'conflict',
                  confidence: 0.9,
                  explanation: 'Direct HTTP call',
                  suggestion: 'Use Kafka',
                  context: JSON.stringify({ prUrl: 'https://bb/7', files: ['services/billing/client.ts'] }),
                },
                {
                  id: 'f-sec',
                  target_type: 'jira',
                  target_id: 'SEC-99',
                  decision_id: 'd-billing',
                  verdict: 'conflict',
                  confidence: 0.9,
                  explanation: 'Restricted issue',
                  suggestion: '',
                  context: null,
                },
              ],
            };
          }
          return { rows: [] };
        }),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const res = (await getContext({ target: 'services/billing/client.ts SEC-99' })) as {
      decisions: Array<{ id: string }>;
      openFindings: Array<{ findingId: string }>;
    };
    expect(res.decisions[0]?.id).toBe('d-billing');
    expect(res.openFindings.map((f) => f.findingId)).toEqual(['f-pr']);
  });

  it('decisionBridge webtrigger enforces HMAC auth and syncs valid payloads', async () => {
    const prev = process.env.DRIFT_BRIDGE_SECRET;
    process.env.DRIFT_BRIDGE_SECRET = 'bridge-secret';
    try {
      const unauthorized = await decisionBridge({ body: '{}', headers: {} });
      expect(unauthorized).toEqual({ outputKey: 'unauthorized' });

      const payload = JSON.stringify({
        pages: [
          {
            pageId: 'p-1',
            title: 'ADR-001',
            decisions: [
              {
                statement: 'Use PostgreSQL only',
                source_quote: 'Use PostgreSQL as system of record.',
                confidence: 0.9,
              },
            ],
          },
        ],
      });
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = signHmacPayload('bridge-secret', ts, payload);

      mockExecuteRaw.mockResolvedValue({ rows: [] });
      mockPrepare.mockImplementation(() => {
        const bound = { execute: vi.fn(async () => ({ rows: [] })) };
        return {
          bindParams: vi.fn(() => bound),
          execute: bound.execute,
        };
      });

      const okRes = await decisionBridge({
        body: payload,
        headers: { 'x-drift-signature': [sig], 'x-drift-timestamp': [ts] },
      });
      expect(okRes).toEqual({ outputKey: 'synced' });

      const badBody = 'not-json';
      const badRes = await decisionBridge({
        body: badBody,
        headers: { 'x-drift-signature': signHmacPayload('bridge-secret', ts, badBody), 'x-drift-timestamp': ts },
      });
      expect(badRes).toEqual({ outputKey: 'bad-request' });
    } finally {
      process.env.DRIFT_BRIDGE_SECRET = prev;
    }
  });

  it('explainWhy validates target and traces decision why-chain safely', async () => {
    expect(await explainWhy({ target: '' })).toEqual({
      error: 'Provide a Jira issue key, pull request ref, file path, decision id, or topic.',
    });

    const d = makeDecision({
      id: 'd-why',
      page_id: 'p-4',
      page_title: 'ADR-004',
      statement: 'Billing uses Kafka events',
    });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => (query.includes('FROM decisions') ? { rows: [d] } : { rows: [] })),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const res = (await explainWhy({ target: 'd-why' })) as { decisions: Array<{ id: string }>; summary: string };
    expect(res.decisions.map((x) => x.id)).toEqual(['d-why']);
    expect(res.summary).toContain('1 documented decision');
  });
});
