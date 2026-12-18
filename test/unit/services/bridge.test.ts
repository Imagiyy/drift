import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyDecisionSnapshotSync, indexRepoAdrs, resolveDecisionsForPullRequest } from '../../../src/services/bridge';
import { resetSettingsCache } from '../../../src/services/settings';
import { makeDecision } from '../../helpers/factories';
import { mockChat, mockExecuteRaw, mockPrepare, mockRequestBitbucket } from '../../helpers/forgeMocks';

describe('cross-install decision bridge (Option D + static webtrigger sync)', () => {
  beforeEach(() => {
    resetSettingsCache();
  });

  it('indexes in-repo ADRs from docs/decisions with verbatim quote verification', async () => {
    const adrMd = [
      '# ADR-004: Billing and Ledger events',
      '',
      'The Billing service must never call the Ledger service directly over HTTP or gRPC.',
      'All Billing to Ledger interactions go through Kafka topic ledger.commands.v1.',
    ].join('\n');

    mockRequestBitbucket
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          values: [{ path: 'docs/decisions/0004-billing.md', type: 'commit_file' }],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => adrMd,
      })
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'Not Found' });

    const boundCalls: unknown[][] = [];
    mockExecuteRaw.mockResolvedValue({ rows: [] });
    mockPrepare.mockImplementation(() => {
      const bound = { execute: vi.fn(async () => ({ rows: [] })) };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          boundCalls.push(args);
          return bound;
        }),
        execute: bound.execute,
      };
    });

    mockChat.mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: JSON.stringify({
              decisions: [
                {
                  statement: 'Billing must never call Ledger directly',
                  rationale: 'Prevent cascading latency',
                  scope: 'billing',
                  tags: ['billing', 'ledger'],
                  source_quote: 'The Billing service must never call the Ledger service directly over HTTP or gRPC.',
                  confidence: 0.95,
                },
                {
                  statement: 'Invented ADR rule',
                  rationale: 'None',
                  scope: 'billing',
                  tags: [],
                  source_quote: 'This sentence does not exist in the markdown file.',
                  confidence: 0.99,
                },
              ],
            }),
          },
        },
      ],
      usage: { total_tokens: 75 },
    });

    const stats = await indexRepoAdrs({
      workspace: 'demo-workspace',
      repoSlug: 'lumen-payments',
      ref: 'main',
      repoWebUrl: 'https://bitbucket.org/demo-workspace/lumen-payments',
    });

    expect(stats).toEqual({ indexed: 1, unchanged: 0 });
    expect(
      boundCalls.some((args) => args.includes('Billing must never call Ledger directly') && args.includes('repo')),
    ).toBe(true);
    expect(boundCalls.some((args) => args.includes('Invented ADR rule'))).toBe(false);
  });

  it('gracefully falls back to existing Forge SQL decisions if Bitbucket repo ADR fetch fails', async () => {
    const sqlDecision = makeDecision({ id: 'd-sql', statement: 'Use PostgreSQL', source_kind: 'confluence' });
    mockRequestBitbucket.mockRejectedValueOnce(new Error('403 Forbidden'));
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => (query.includes('FROM decisions') ? { rows: [sqlDecision] } : { rows: [] })),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const res = await resolveDecisionsForPullRequest({
      workspace: 'ws',
      repoSlug: 'repo',
      destinationBranch: 'main',
    });

    expect(res.decisionsSource).toBe('sql');
    expect(res.decisions).toHaveLength(1);
    expect(res.decisions[0]?.id).toBe('d-sql');
  });

  it('validates and upserts inbound snapshot sync payloads', async () => {
    const boundCalls: unknown[][] = [];
    mockExecuteRaw.mockResolvedValue({ rows: [] });
    mockPrepare.mockImplementation(() => {
      const bound = { execute: vi.fn(async () => ({ rows: [] })) };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          boundCalls.push(args);
          return bound;
        }),
        execute: bound.execute,
      };
    });

    const synced = await applyDecisionSnapshotSync({
      pages: [
        {
          pageId: '101',
          title: 'ADR-001',
          spaceKey: 'ENG',
          decisions: [
            {
              statement: 'PostgreSQL is system of record',
              source_quote: 'We use PostgreSQL as the system of record.',
              confidence: 0.9,
            },
          ],
        },
      ],
    });

    expect(synced).toEqual({ syncedPages: 1, syncedDecisions: 1 });
    expect(boundCalls.some((args) => args.includes('PostgreSQL is system of record'))).toBe(true);
    await expect(applyDecisionSnapshotSync({ pages: [{ pageId: '' }] })).rejects.toThrow();
  });
});
