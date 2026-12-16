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

  it('posts a context brief ADF comment and audit entry while dropping hallucinated ids', async () => {
    const d1 = makeDecision({
      id: 'd-1',
      statement: 'Billing must never call Ledger directly',
      owner_account_id: 'acc-owner',
    });
    let postedBody: unknown;

    mockRequestJira.mockImplementation(async (_url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'POST') {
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

    const auditCalls: unknown[][] = [];
    mockExecuteRaw.mockResolvedValue({ rows: [] });
    mockPrepare.mockImplementation((query?: string) => {
      const bound = {
        execute: vi.fn(async () => (query?.includes('FROM decisions') ? { rows: [d1] } : { rows: [] })),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          if (query?.includes('INSERT INTO audit')) auditCalls.push(args);
          return bound;
        }),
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
    expect(JSON.stringify(postedBody)).toContain('Drift Context Brief for PAY-10');
    expect(auditCalls.some((a) => a.includes('issue.brief_posted'))).toBe(true);
  });
});
