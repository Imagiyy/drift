import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkIssue, promptDecisionUpdateOnDone } from '../../../src/services/issues';
import { resetSettingsCache } from '../../../src/services/settings';
import { makeDecision } from '../../helpers/factories';
import { mockChat, mockExecuteRaw, mockPrepare, mockRequestJira } from '../../helpers/forgeMocks';

describe('checkIssue idempotency, hash-skip, and comment modes', () => {
  beforeEach(() => {
    resetSettingsCache();
  });

  it('never double-comments when two checks run or the same issue event is delivered twice', async () => {
    const d1 = makeDecision({ id: 'd-1', statement: 'Billing must never call Ledger directly' });
    const claimedIds = new Set<string>();
    let savedHash: string | undefined;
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
          if (query?.includes('FROM issue_checks')) {
            return { rows: savedHash ? [{ content_hash: savedHash }] : [] };
          }
          if (query?.includes('SELECT decision_id FROM findings')) {
            return { rows: claimedIds.size > 0 ? [{ decision_id: 'd-1' }] : [] };
          }
          if (query?.includes('INSERT IGNORE INTO findings')) {
            const first = !claimedIds.has('d-1');
            claimedIds.add('d-1');
            return { rows: { affectedRows: first ? 1 : 0 } };
          }
          return { rows: [] };
        }),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          if (query?.includes('INSERT INTO issue_checks')) savedHash = String(args[1]);
          return bound;
        }),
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
    expect(mockChat).toHaveBeenCalledTimes(1);

    // Second check with unchanged text skips the LLM call completely.
    const unchanged = await checkIssue('PAY-1', { post: true });
    expect(unchanged).toEqual({ status: 'skipped', reason: 'unchanged' });
    expect(mockChat).toHaveBeenCalledTimes(1);

    // Forced re-check (e.g. panel "Re-check now") runs LLM but never double-comments.
    const forced = await checkIssue('PAY-1', { post: true, force: true });
    expect(forced.status).toBe('flagged');
    if (forced.status === 'flagged') expect(forced.posted).toBe(0);
    expect(commentCount).toBe(1);
  });

  it('rolls back claimed findings when addComment fails so retries can post the comment', async () => {
    const d1 = makeDecision({ id: 'd-1', statement: 'Billing must never call Ledger directly' });
    const deletedIds: string[] = [];

    mockRequestJira.mockImplementation(async (_url: string, init?: { method?: string }) => {
      if (init?.method === 'POST') {
        return { ok: false, status: 503, text: async () => 'Service Unavailable' };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          key: 'PAY-4',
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
          if (query?.includes('INSERT IGNORE INTO findings')) return { rows: { affectedRows: 1 } };
          return { rows: [] };
        }),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          if (query?.includes('DELETE FROM findings WHERE id = ?')) deletedIds.push(String(args[0]));
          return bound;
        }),
        execute: bound.execute,
      };
    });

    mockChat.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              findings: [{ decision_id: 'd-1', verdict: 'conflict', explanation: 'Direct call.', confidence: 0.9 }],
            }),
          },
        },
      ],
      usage: { total_tokens: 90 },
    });

    await expect(checkIssue('PAY-4', { post: true })).rejects.toThrow(/Jira comment on PAY-4 failed: 503/);
    expect(deletedIds).toHaveLength(1);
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
          if (query?.includes('INSERT IGNORE INTO findings')) return { rows: { affectedRows: 1 } };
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

  it('prompts once when an issue with an open conflict moves to Done and rolls back claim if comment fails', async () => {
    const d1 = makeDecision({ id: 'd-1', statement: 'Billing must never call Ledger directly' });
    let commentCount = 0;
    let claimed = false;
    let failComment = true;
    const deletedAuditIds: string[] = [];

    mockRequestJira.mockImplementation(async (_url: string, init?: { method?: string }) => {
      if (init?.method === 'POST') {
        if (failComment) return { ok: false, status: 503, text: async () => 'Unavailable' };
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
          if (query?.includes('INSERT IGNORE INTO audit')) {
            const first = !claimed;
            claimed = true;
            return { rows: { affectedRows: first ? 1 : 0 } };
          }
          if (query?.includes('DELETE FROM audit WHERE id = ?')) {
            claimed = false;
            return { rows: [] };
          }
          if (query?.includes('FROM decisions')) return { rows: [d1] };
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

    await expect(promptDecisionUpdateOnDone('PAY-3')).rejects.toThrow(/Jira comment on PAY-3 failed: 503/);
    expect(deletedAuditIds).toHaveLength(1);
    expect(commentCount).toBe(0);

    failComment = false;
    const first = await promptDecisionUpdateOnDone('PAY-3');
    expect(first).toEqual({ status: 'prompted', count: 1 });
    expect(commentCount).toBe(1);

    const second = await promptDecisionUpdateOnDone('PAY-3');
    expect(second).toEqual({ status: 'skipped' });
    expect(commentCount).toBe(1);
  });

  it('auto-resolves obsolete Jira findings on clean re-check and suppresses done-prompts in panel-only mode', async () => {
    const d1 = makeDecision({ id: 'd-1', statement: 'Billing must never call Ledger directly' });
    mockRequestJira.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        key: 'PAY-15',
        fields: {
          summary: 'Billing emits Kafka events to Ledger',
          description: 'Clean event-driven implementation for billing.',
          issuetype: { name: 'Task' },
          status: { name: 'To Do' },
          labels: [],
        },
      }),
    });

    const queries: Array<{ query: string; args: unknown[] }> = [];
    mockExecuteRaw.mockResolvedValue({ rows: [] });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('FROM settings')) {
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
          if (query.includes('FROM decisions')) return { rows: [d1] };
          if (query.includes("resolved_by = 'auto-recheck'")) return { rows: { affectedRows: 1 } };
          return { rows: [] };
        }),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          queries.push({ query, args });
          return bound;
        }),
        execute: bound.execute,
      };
    });

    mockChat.mockResolvedValueOnce({
      choices: [{ message: { content: JSON.stringify({ findings: [] }) } }],
      usage: { total_tokens: 40 },
    });

    const res = await checkIssue('PAY-15', { post: true });
    expect(res.status).toBe('clean');
    expect(queries.some((q) => q.query.includes("resolved_by = 'auto-recheck'") && q.args.includes('PAY-15'))).toBe(
      true,
    );

    const promptRes = await promptDecisionUpdateOnDone('PAY-15');
    expect(promptRes).toEqual({ status: 'skipped' });
  });
});
