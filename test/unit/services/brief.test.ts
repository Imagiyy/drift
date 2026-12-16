import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateIssueBrief, vetBriefDecisions } from '../../../src/services/brief';
import { resetSettingsCache } from '../../../src/services/settings';
import { makeDecision } from '../../helpers/factories';
import { mockChat, mockExecuteRaw, mockPrepare, mockRequestJira } from '../../helpers/forgeMocks';

describe('vetBriefDecisions', () => {
  it('drops unknown decision ids and duplicates', () => {
    const candidates = [makeDecision({ id: 'd-1', statement: 'Use Postgres' })];
    const out = vetBriefDecisions(
      [
        { decision_id: 'd-1', relevance: 'Applies to ledger storage' },
        { decision_id: 'd-1', relevance: 'Duplicate' },
        { decision_id: 'ghost', relevance: 'Hallucinated' },
      ],
      candidates,
    );
    expect(out).toHaveLength(1);
    expect(out[0]?.decision.id).toBe('d-1');
  });
});

describe('generateIssueBrief', () => {
  beforeEach(() => {
    resetSettingsCache();
  });

  it('posts a context brief once, persists findings for the panel, and deduplicates retries', async () => {
    const d1 = makeDecision({
      id: 'd-1',
      statement: 'Billing must never call Ledger directly',
      owner_account_id: 'acc-owner',
    });
    let postedBody: unknown;
    let commentCount = 0;
    let briefClaimed = false;
    let findingClaimed = false;

    mockRequestJira.mockImplementation(async (_url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'POST') {
        commentCount++;
        postedBody = JSON.parse(init.body ?? '{}');
        return { ok: true, status: 201, text: async () => '' };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          key: 'PAY-10',
          fields: {
            summary: 'Invoice settlement service',
            description: 'Connect Billing to Ledger via REST or Kafka.',
            issuetype: { name: 'Story' },
            status: { name: 'To Do' },
            labels: ['billing'],
          },
        }),
      };
    });

    mockExecuteRaw.mockResolvedValue({ rows: [] });
    mockPrepare.mockImplementation((query?: string) => {
      const bound = {
        execute: vi.fn(async () => {
          if (query?.includes('FROM decisions')) return { rows: [d1] };
          if (query?.includes('INSERT IGNORE INTO audit')) {
            const first = !briefClaimed;
            briefClaimed = true;
            return { rows: { affectedRows: first ? 1 : 0 } };
          }
          if (query?.includes('INSERT IGNORE INTO findings')) {
            findingClaimed = true;
            return { rows: { affectedRows: 1 } };
          }
          return { rows: [] };
        }),
      };
      return {
        bindParams: vi.fn(() => bound),
        execute: bound.execute,
      };
    });

    mockChat.mockImplementation(async ({ model }: { model: string }) => {
      if (model.includes('sonnet')) {
        return {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  findings: [{ decision_id: 'd-1', verdict: 'risk', explanation: 'Mentions REST.', confidence: 0.85 }],
                }),
              },
            },
          ],
          usage: { total_tokens: 100 },
        };
      }
      return {
        choices: [
          {
            message: {
              content: JSON.stringify({
                summary: 'Billing must talk to Ledger only over Kafka.',
                relevant_decisions: [
                  { decision_id: 'd-1', relevance: 'Forbids direct REST calls.' },
                  { decision_id: 'fake-id', relevance: 'Should be dropped.' },
                ],
                open_questions: ['Which Kafka topic version is targeted?'],
                recommended_actions: ['Publish to ledger.commands.v1'],
              }),
            },
          },
        ],
        usage: { total_tokens: 90 },
      };
    });

    const outcome = await generateIssueBrief('PAY-10', { post: true });
    expect(outcome.status).toBe('generated');
    expect(outcome.relevantDecisions).toHaveLength(1);
    expect(outcome.conflicts).toHaveLength(1);
    expect(findingClaimed).toBe(true);
    expect(JSON.stringify(postedBody)).toContain('Drift Context Brief for PAY-10');
    expect(commentCount).toBe(1);

    // Duplicate delivery for the same issue text does not post a second brief.
    const dup = await generateIssueBrief('PAY-10', { post: true });
    expect(dup.status).toBe('skipped');
    expect(commentCount).toBe(1);
  });

  it('releases brief claim if posting fails so retry can succeed', async () => {
    const d1 = makeDecision({ id: 'd-1', statement: 'Use PostgreSQL' });
    const deletedAuditIds: string[] = [];

    mockRequestJira.mockImplementation(async (_url: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return { ok: false, status: 500, text: async () => 'Error' };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          key: 'PAY-11',
          fields: { summary: 'Database choice', description: 'Consider MongoDB', issuetype: { name: 'Task' } },
        }),
      };
    });

    mockExecuteRaw.mockResolvedValue({ rows: [] });
    mockPrepare.mockImplementation((query?: string) => {
      const bound = {
        execute: vi.fn(async () => {
          if (query?.includes('FROM decisions')) return { rows: [d1] };
          if (query?.includes('INSERT IGNORE INTO audit')) return { rows: { affectedRows: 1 } };
          return { rows: [] };
        }),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          if (query?.includes('DELETE FROM audit WHERE id = ?')) deletedAuditIds.push(String(args[0]));
          return bound;
        }),
        execute: bound.execute,
      };
    });

    mockChat.mockImplementation(async ({ model }: { model: string }) => ({
      choices: [
        {
          message: {
            content: JSON.stringify(
              model.includes('sonnet')
                ? { findings: [] }
                : {
                    summary: 'Use PostgreSQL for billing.',
                    relevant_decisions: [],
                    open_questions: [],
                    recommended_actions: [],
                  },
            ),
          },
        },
      ],
      usage: { total_tokens: 50 },
    }));

    await expect(generateIssueBrief('PAY-11', { post: true })).rejects.toThrow(/Jira comment on PAY-11 failed: 500/);
    expect(deletedAuditIds).toHaveLength(1);
  });

  it('does NOT delete brief claim if claimFinding fails after addComment already posted', async () => {
    const d1 = makeDecision({ id: 'd-1', statement: 'Use PostgreSQL' });
    const deletedAuditIds: string[] = [];

    mockRequestJira.mockImplementation(async (_url: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return { ok: true, status: 201, text: async () => '' };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          key: 'PAY-12',
          fields: { summary: 'Database choice', description: 'Consider MongoDB', issuetype: { name: 'Task' } },
        }),
      };
    });

    mockExecuteRaw.mockResolvedValue({ rows: [] });
    mockPrepare.mockImplementation((query?: string) => {
      const bound = {
        execute: vi.fn(async () => {
          if (query?.includes('FROM decisions')) return { rows: [d1] };
          if (query?.includes('INSERT IGNORE INTO audit')) return { rows: { affectedRows: 1 } };
          if (query?.includes('INSERT IGNORE INTO findings')) throw new Error('Transient SQL error');
          return { rows: [] };
        }),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          if (query?.includes('DELETE FROM audit WHERE id = ?')) deletedAuditIds.push(String(args[0]));
          return bound;
        }),
        execute: bound.execute,
      };
    });

    mockChat.mockImplementation(async ({ model }: { model: string }) => ({
      choices: [
        {
          message: {
            content: JSON.stringify(
              model.includes('sonnet')
                ? {
                    findings: [
                      { decision_id: 'd-1', verdict: 'conflict', explanation: 'Uses MongoDB.', confidence: 0.9 },
                    ],
                  }
                : {
                    summary: 'Use PostgreSQL for billing.',
                    relevant_decisions: [],
                    open_questions: [],
                    recommended_actions: [],
                  },
            ),
          },
        },
      ],
      usage: { total_tokens: 50 },
    }));

    await expect(generateIssueBrief('PAY-12', { post: true })).rejects.toThrow(/Transient SQL error/);
    expect(deletedAuditIds).toHaveLength(0);
  });
});
