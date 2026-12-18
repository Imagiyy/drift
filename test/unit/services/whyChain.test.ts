import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetUsersCache } from '../../../src/atlassian/users';
import { buildWhyChain } from '../../../src/services/whyChain';
import { makeDecision, makeFinding } from '../../helpers/factories';
import {
  mockPrepare,
  mockRequestBitbucket,
  mockRequestConfluence,
  mockRequestJira,
  mockRequestTeamworkGraph,
} from '../../helpers/forgeMocks';

describe('whyChain service', () => {
  beforeEach(() => {
    resetUsersCache();
  });

  it('builds PR -> Issue -> Design Page -> Decision -> Owner & Team chain for a visible Jira key', async () => {
    const dec = makeDecision({
      id: 'dec-4',
      page_id: 'p-4',
      space_key: 'ENG',
      page_title: 'ADR-004: Billing and Ledger',
      page_url: 'https://site/wiki/p-4',
      statement: 'Billing must never call Ledger directly',
      owner_account_id: 'acc-owner',
    });
    const finding = makeFinding({
      id: 'f-1',
      target_type: 'jira',
      target_id: 'PAY-1',
      decision_id: 'dec-4',
      context: JSON.stringify({
        repo: 'ws/lumen-payments',
        prId: 7,
        prTitle: 'PAY-1: Call Ledger REST API',
        prUrl: 'https://bb/ws/lumen-payments/pull-requests/7',
      }),
    });

    mockRequestConfluence.mockImplementation(async (url: string) => {
      if (url.includes('/wiki/api/v2/spaces')) {
        return { ok: true, status: 200, json: async () => ({ results: [{ key: 'ENG' }] }) };
      }
      if (url.includes('/wiki/api/v2/pages/p-4')) return { ok: true, status: 200 };
      return { ok: false, status: 404 };
    });

    mockRequestJira
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          key: 'PAY-1',
          fields: {
            summary: 'Billing calls Ledger REST',
            description: null,
            issuetype: { name: 'Task' },
            status: { name: 'To Do' },
            labels: [],
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [{ object: { title: 'ADR-004 spec', url: 'https://site/wiki/p-4' } }],
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ accountId: 'acc-owner', displayName: 'Priya Nair' }),
      });

    mockRequestBitbucket.mockResolvedValueOnce({ ok: true, status: 200 });
    mockRequestTeamworkGraph.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          atlassianUserInTeams: {
            edges: [{ node: { id: 'team-pay', displayName: 'Payments Core' } }],
          },
        },
      }),
    });

    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('FROM decisions')) return { rows: [dec] };
          if (query.includes('FROM findings')) return { rows: [finding] };
          if (query.includes('FROM pages')) {
            return {
              rows: [{ page_id: 'p-4', title: 'ADR-004', url: 'https://site/wiki/p-4', owner_account_id: 'acc-owner' }],
            };
          }
          return { rows: [] };
        }),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const chain = await buildWhyChain('PAY-1', { asUser: true });
    expect(chain.decisions).toHaveLength(1);
    expect(chain.decisions[0]).toMatchObject({
      id: 'dec-4',
      ownerName: 'Priya Nair',
      teamName: 'Payments Core',
    });
    expect(chain.nodes.map((n) => n.kind)).toEqual(expect.arrayContaining(['issue', 'pr', 'page', 'user', 'team']));
    expect(chain.links.length).toBeGreaterThanOrEqual(4);
  });

  it('refuses to leak decisions for a Jira issue hidden from the caller', async () => {
    mockRequestConfluence.mockImplementation(async (url: string) => {
      if (url.includes('/wiki/api/v2/spaces')) {
        return { ok: true, status: 200, json: async () => ({ results: [{ key: 'ENG' }] }) };
      }
      if (url.includes('/wiki/api/v2/pages/p-4')) return { ok: true, status: 200 };
      return { ok: false, status: 404 };
    });

    mockRequestJira.mockResolvedValueOnce({ ok: false, status: 404 });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => (query.includes('FROM decisions') ? { rows: [makeDecision()] } : { rows: [] })),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const chain = await buildWhyChain('SECRET-42', { asUser: true });
    expect(chain.decisions).toEqual([]);
    expect(chain.summary).toContain('not found or is not visible');
  });

  it('builds why-chain from PR ref and topic search queries', async () => {
    const dec = makeDecision({
      id: 'dec-kafka',
      page_id: 'p-4',
      page_title: 'ADR-004: Billing and Ledger',
      statement: 'Billing must publish Kafka events instead of calling Ledger',
      tags: 'billing,kafka,ledger',
    });
    const prFinding = makeFinding({
      id: 'f-pr',
      target_type: 'bitbucket-pr',
      target_id: 'ws/lumen-payments#7',
      decision_id: 'dec-kafka',
      context: JSON.stringify({ prTitle: 'Fix ledger call', prUrl: 'https://bb/7', jiraKeys: ['PAY-1'] }),
    });

    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('FROM decisions')) return { rows: [dec] };
          if (query.includes('FROM findings')) return { rows: [prFinding] };
          if (query.includes('FROM links')) {
            return {
              rows: [
                {
                  from_kind: 'pr',
                  from_id: 'ws/lumen-payments#7',
                  to_kind: 'page',
                  to_id: 'p-4',
                  relation: 'governed_by',
                },
              ],
            };
          }
          if (query.includes('FROM pages'))
            return { rows: [{ page_id: 'p-4', title: 'ADR-004', owner_account_id: '' }] };
          return { rows: [] };
        }),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const prChain = await buildWhyChain('ws/lumen-payments#7');
    expect(prChain.decisions[0]?.id).toBe('dec-kafka');
    expect(prChain.nodes.some((n) => n.kind === 'issue' && n.id === 'PAY-1')).toBe(true);

    const topicChain = await buildWhyChain('why billing kafka events');
    expect(topicChain.decisions[0]?.id).toBe('dec-kafka');
  });

  it('filters restricted spaces/pages and fails closed on Confluence errors when building why-chain asUser', async () => {
    const publicDec = makeDecision({
      id: 'dec-eng',
      page_id: 'p-eng',
      space_key: 'ENG',
      statement: 'Billing publishes Kafka payment events',
      tags: 'billing,kafka',
    });
    const restrictedSameSpaceDec = makeDecision({
      id: 'dec-priv',
      page_id: 'p-priv',
      space_key: 'ENG',
      statement: 'Private executive Kafka rule',
      tags: 'billing,kafka',
    });
    const secretDec = makeDecision({
      id: 'dec-sec',
      page_id: 'p-sec',
      space_key: 'SEC',
      statement: 'Restricted treasury Kafka secret rule',
      tags: 'billing,kafka',
    });

    mockRequestConfluence.mockImplementation(async (url: string) => {
      if (url.includes('/wiki/api/v2/spaces')) {
        return { ok: true, status: 200, json: async () => ({ results: [{ key: 'ENG' }] }) };
      }
      if (url.includes('/wiki/api/v2/pages/p-eng')) return { ok: true, status: 200 };
      return { ok: false, status: 404 };
    });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () =>
          query.includes('FROM decisions') ? { rows: [publicDec, restrictedSameSpaceDec, secretDec] } : { rows: [] },
        ),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const chain = await buildWhyChain('billing kafka', { asUser: true });
    expect(chain.decisions.map((d) => d.id)).toEqual(['dec-eng']);

    mockRequestConfluence.mockRejectedValueOnce(new Error('Confluence error'));
    const failedClosed = await buildWhyChain('billing kafka', { asUser: true });
    expect(failedClosed.decisions).toEqual([]);
  });

  it('finds matching decisions past page 100 in why-chain with bounded page permission checks', async () => {
    const bulk = Array.from({ length: 115 }, (_, idx) =>
      makeDecision({
        id: `dec-bulk-${idx}`,
        page_id: String(2000 + idx),
        space_key: 'ENG',
        statement: `General service rule ${idx}`,
      }),
    );
    const hiddenHigh = makeDecision({
      id: 'dec-hidden-match',
      page_id: '2115',
      space_key: 'ENG',
      statement: 'Outbox pattern required for ledger settlement transfers',
    });
    const visibleHigh = makeDecision({
      id: 'dec-visible-match',
      page_id: '2116',
      space_key: 'ENG',
      statement: 'Outbox pattern required for billing invoice transfers',
    });

    const urls: string[] = [];
    mockRequestConfluence.mockImplementation(async (url: string) => {
      urls.push(url);
      if (url.includes('/wiki/api/v2/spaces')) {
        return { ok: true, status: 200, json: async () => ({ results: [{ key: 'ENG' }] }) };
      }
      if (url.startsWith('/wiki/api/v2/pages?')) {
        return { ok: true, status: 200, json: async () => ({ results: [{ id: '2116' }] }) };
      }
      if (url.includes('/wiki/api/v2/pages/2116')) return { ok: true, status: 200 };
      return { ok: false, status: 404 };
    });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () =>
          query.includes('FROM decisions') ? { rows: [...bulk, hiddenHigh, visibleHigh] } : { rows: [] },
        ),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const chain = await buildWhyChain('outbox pattern transfers', { asUser: true });
    expect(chain.decisions.map((d) => d.id)).toEqual(['dec-visible-match']);
    expect(urls.length).toBeLessThanOrEqual(4);
  });

  it('refuses restricted Bitbucket PR targets in whyChain when asUser=true', async () => {
    mockRequestBitbucket.mockResolvedValueOnce({ ok: false, status: 403 });
    const chain = await buildWhyChain('ws/private-repo#42', { asUser: true });
    expect(chain.decisions).toEqual([]);
    expect(chain.summary).toContain('not visible');
  });
});
