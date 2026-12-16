import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkIssue, promptDecisionUpdateOnDone } from '../../../src/services/issues';
import { resetSettingsCache } from '../../../src/services/settings';
import { makeDecision } from '../../helpers/factories';
import { mockChat, mockExecuteRaw, mockPrepare, mockRequestJira } from '../../helpers/forgeMocks';

describe('checkIssue idempotency and comment modes', () => {
  beforeEach(() => {
    resetSettingsCache();
  });

  it('never double-comments when the same issue event is delivered twice', async () => {
    const d1 = makeDecision({ id: 'd-1', statement: 'Billing must never call Ledger directly' });
    const reportedIds = new Set<string>();
    let commentCount = 0;

    mockRequestJira.mockImplementation(async (url: string, init?: { method?: string }) => {
      if (init?.method === 'POST' && url.includes('/comment')) {
        commentCount++;
        return { ok: true, status: 201, text: async () => '' };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          key: 'PAY-1',
          fields: {
            summary: 'Billing calls Ledger REST API directly',
            description: 'Proposal: call POST /ledger/entries synchronously from Billing.',
            issuetype: { name: 'Task' },
            status: { name: 'To Do' },
            labels: [],
          },
        }),
      };
    });

    mockExecuteRaw.mockResolvedValue({ rows: [] });
    mockPrepare.mockImplementation((query?: string) => {
      const bound = {
        execute: vi.fn(async () => {
          if (query?.includes('FROM decisions')) return { rows: [d1] };
          if (query?.includes('SELECT decision_id FROM findings')) {
            return { rows: [...reportedIds].map((id) => ({ decision_id: id })) };
          }
          if (query?.includes('INSERT INTO findings')) {
            reportedIds.add('d-1');
            return { rows: [] };
          }
          return { rows: [] };
        }),
      };
      return {
        bindParams: vi.fn(() => bound),
        execute: bound.execute,
      };
    });

    mockChat.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              findings: [
                {
                  decision_id: 'd-1',
                  verdict: 'conflict',
                  explanation: 'Calls Ledger synchronously.',
                  suggestion: 'Use Kafka.',
                  confidence: 0.92,
                },
              ],
            }),
          },
        },
      ],
      usage: { total_tokens: 120 },
    });

    const first = await checkIssue('PAY-1', { post: true });
    expect(first.status).toBe('flagged');
    if (first.status === 'flagged') expect(first.posted).toBe(1);
    expect(commentCount).toBe(1);

    const second = await checkIssue('PAY-1', { post: true });
    expect(second.status).toBe('flagged');
    if (second.status === 'flagged') expect(second.posted).toBe(0);
    expect(commentCount).toBe(1);
  });

  it('skips Jira comment when commentMode is panel-only', async () => {
    const d1 = makeDecision({ id: 'd-1', statement: 'Billing must never call Ledger directly' });
    let commentCount = 0;

    mockRequestJira.mockImplementation(async (_url: string, init?: { method?: string }) => {
      if (init?.method === 'POST') {
        commentCount++;
        return { ok: true, status: 201, text: async () => '' };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          key: 'PAY-2',
          fields: {
            summary: 'Billing calls Ledger REST API directly',
            description: 'Proposal: call POST /ledger/entries synchronously from Billing.',
            issuetype: { name: 'Task' },
            status: { name: 'To Do' },
            labels: [],
          },
        }),
      };
    });

    mockExecuteRaw.mockResolvedValue({ rows: [] });
    mockPrepare.mockImplementation((query?: string) => {
      const bound = {
        execute: vi.fn(async () => {
          if (query?.includes('FROM settings')) {
            return {
              rows: [
                {
                  id: 'default',
                  watched_spaces: '',
                  min_finding_confidence: 0.7,
                  min_decision_confidence: 0.5,
                  comment_mode: 'panel-only',
                  extract_model: 'claude-haiku-5-5',
                  check_model: 'claude-sonnet-5-5',
                  updated_at: '2026-12-16 00:00:00',
                },
              ],
            };
          }
          if (query?.includes('FROM decisions')) return { rows: [d1] };
          return { rows: [] };
        }),
      };
      return {
        bindParams: vi.fn(() => bound),
        execute: bound.execute,
      };
    });

    mockChat.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              findings: [
                {
                  decision_id: 'd-1',
                  verdict: 'conflict',
                  explanation: 'Calls Ledger synchronously.',
                  confidence: 0.92,
                },
              ],
            }),
          },
        },
      ],
      usage: { total_tokens: 100 },
    });

    const outcome = await checkIssue('PAY-2', { post: true });
    expect(outcome.status).toBe('flagged');
    if (outcome.status === 'flagged') expect(outcome.posted).toBe(1);
    expect(commentCount).toBe(0);
  });

  it('prompts once when an issue with an open conflict moves to Done', async () => {
    const d1 = makeDecision({ id: 'd-1', statement: 'Billing must never call Ledger directly' });
    let commentCount = 0;
    let prompted = false;

    mockRequestJira.mockImplementation(async (_url: string, init?: { method?: string }) => {
      if (init?.method === 'POST') {
        commentCount++;
        return { ok: true, status: 201, text: async () => '' };
      }
      return { ok: true, status: 404 };
    });

    mockPrepare.mockImplementation((query?: string) => {
      const bound = {
        execute: vi.fn(async () => {
          if (query?.includes('FROM findings')) {
            return {
              rows: [
                {
                  id: 'f-1',
                  target_type: 'jira',
                  target_id: 'PAY-3',
                  decision_id: 'd-1',
                  decision_statement: d1.statement,
                  verdict: 'conflict',
                  explanation: 'Direct call',
                  suggestion: '',
                  confidence: 0.9,
                  status: 'open',
                  resolved_by: '',
                  created_at: '2026-12-16 00:00:00',
                },
              ],
            };
          }
          if (query?.includes('FROM audit')) {
            return {
              rows: prompted
                ? [{ id: 'a-1', action: 'issue.done_prompted', target_type: 'jira', target_id: 'PAY-3' }]
                : [],
            };
          }
          if (query?.includes('FROM decisions')) return { rows: [d1] };
          if (query?.includes('INSERT INTO audit')) {
            prompted = true;
            return { rows: [] };
          }
          return { rows: [] };
        }),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const first = await promptDecisionUpdateOnDone('PAY-3');
    expect(first).toEqual({ status: 'prompted', count: 1 });
    expect(commentCount).toBe(1);

    const second = await promptDecisionUpdateOnDone('PAY-3');
    expect(second).toEqual({ status: 'skipped' });
    expect(commentCount).toBe(1);
  });
});

