import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkIssueConsumer } from '../../src/handlers/consumers/checkIssue';
import { indexPageConsumer } from '../../src/handlers/consumers/indexPage';
import { staleConsumer } from '../../src/handlers/consumers/stale';
import { onPageEvent } from '../../src/handlers/triggers/confluence';
import { onIssueEvent } from '../../src/handlers/triggers/jira';
import { decisionIdFor } from '../../src/db/repo/decisions';
import { resetSettingsCache } from '../../src/services/settings';
import {
  mockChat,
  mockExecuteRaw,
  mockPrepare,
  mockRequestConfluence,
  mockRequestJira,
  queuePushes,
} from '../helpers/forgeMocks';

/**
 * Stateful integration suite covering Confluence indexing -> Jira issue checking
 * -> Done-transition prompt & stale detection, plus 200-page / 100-issue load sanity.
 */
describe('integration: index -> check -> done stale flow & load sanity', () => {
  beforeEach(() => {
    resetSettingsCache();
  });

  it('indexes a Confluence page, flags a conflicting Jira issue, skips duplicate event, and marks stale on Done', async () => {
    const pages = new Map<string, Record<string, unknown>>();
    const decisions = new Map<string, Record<string, unknown>>();
    const findings = new Map<string, Record<string, unknown>>();
    const audits = new Map<string, Record<string, unknown>>();
    const issueChecks = new Map<string, string>();

    mockExecuteRaw.mockResolvedValue({ rows: [] });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        args: [] as unknown[],
        execute: vi.fn(async (): Promise<{ rows: unknown }> => {
          if (query.includes('SELECT * FROM pages WHERE page_id = ?')) {
            const p = pages.get(String(bound.args[0]));
            return { rows: p ? [p] : [] };
          }
          if (query.includes('INSERT INTO decisions')) {
            const [id, page_id, statement, rationale, scope, tags, source_quote, confidence] = bound.args;
            decisions.set(String(id), {
              id,
              page_id,
              statement,
              rationale,
              scope,
              tags,
              source_quote,
              confidence,
              status: decisions.get(String(id))?.status ?? 'active',
              source_kind: 'confluence',
              owner_account_id: 'acc-owner',
              page_title: pages.get(String(page_id))?.title ?? 'ADR-004',
              page_url: pages.get(String(page_id))?.url ?? 'https://site/wiki/p-4',
            });
            return { rows: { affectedRows: 1 } };
          }
          if (query.includes('INSERT INTO pages')) {
            const [page_id, title, space_key, version, content_hash, url, owner_account_id] = bound.args;
            pages.set(String(page_id), { page_id, title, space_key, version, content_hash, url, owner_account_id });
            return { rows: { affectedRows: 1 } };
          }
          if (query.includes('FROM decisions') && query.includes('WHERE page_id !=')) {
            const pageId = String(bound.args[0]);
            return { rows: Array.from(decisions.values()).filter((d) => d.page_id !== pageId) };
          }
          if (query.includes('FROM decisions') && query.includes('WHERE d.page_id = ?')) {
            const pageId = String(bound.args[0]);
            return { rows: Array.from(decisions.values()).filter((d) => d.page_id === pageId) };
          }
          if (query.includes('FROM decisions')) {
            return { rows: Array.from(decisions.values()) };
          }
          if (query.includes('SELECT content_hash FROM issue_checks')) {
            const hashVal = issueChecks.get(String(bound.args[0]));
            return { rows: hashVal ? [{ content_hash: hashVal }] : [] };
          }
          if (query.includes('INSERT INTO issue_checks')) {
            issueChecks.set(String(bound.args[0]), String(bound.args[1]));
            return { rows: { affectedRows: 1 } };
          }
          if (query.includes('SELECT decision_id FROM findings')) {
            const [tt, tid] = bound.args;
            return {
              rows: Array.from(findings.values()).filter((f) => f.target_type === tt && f.target_id === tid),
            };
          }
          if (query.includes('INSERT IGNORE INTO findings')) {
            const [
              id,
              target_type,
              target_id,
              decision_id,
              decision_statement,
              verdict,
              explanation,
              suggestion,
              confidence,
            ] = bound.args;
            if (findings.has(String(id))) return { rows: { affectedRows: 0 } };
            findings.set(String(id), {
              id,
              target_type,
              target_id,
              decision_id,
              decision_statement,
              verdict,
              explanation,
              suggestion,
              confidence,
              status: 'open',
            });
            return { rows: { affectedRows: 1 } };
          }
          if (query.includes('SELECT * FROM findings WHERE target_type = ?')) {
            const [tt, tid] = bound.args;
            return {
              rows: Array.from(findings.values()).filter((f) => f.target_type === tt && f.target_id === tid),
            };
          }
          if (query.includes('INSERT IGNORE INTO audit')) {
            const [id, actor, action, target_type, target_id] = bound.args;
            if (audits.has(String(id))) return { rows: { affectedRows: 0 } };
            audits.set(String(id), { id, actor, action, target_type, target_id });
            return { rows: { affectedRows: 1 } };
          }
          if (query.includes("UPDATE decisions SET status = 'possibly_stale'")) {
            const [reason, , decId] = bound.args;
            const d = decisions.get(String(decId));
            if (d) {
              d.status = 'possibly_stale';
              d.stale_reason = reason;
            }
            return { rows: { affectedRows: 1 } };
          }
          return { rows: [] };
        }),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          bound.args = args;
          return bound;
        }),
        execute: bound.execute,
      };
    });

    const quote = 'The Billing service must never call the Ledger service directly over HTTP or gRPC.';
    const decId = decisionIdFor('page-4', quote);

    // 1. Trigger page event -> queue -> consume indexPage
    await onPageEvent({ eventType: 'avi:confluence:updated:page', content: { id: 'page-4', type: 'page' } });
    expect(queuePushes[0]?.queueKey).toBe('drift-index');

    mockRequestConfluence
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'page-4',
          title: 'ADR-004: Billing and Ledger',
          spaceId: 'sp-1',
          status: 'current',
          ownerId: 'acc-owner',
          version: { number: 1 },
          body: { storage: { value: `<p>${quote} Use Kafka events for all billing updates.</p>` } },
          _links: { base: 'https://site', webui: '/wiki/p-4' },
        }),
      })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ key: 'ENG' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ results: [] }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: 'prop-1' }) });

    mockChat.mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: JSON.stringify({
              decisions: [
                {
                  statement: 'Billing must never call Ledger directly',
                  rationale: 'Prevent cascading outage',
                  scope: 'billing',
                  tags: ['billing', 'ledger'],
                  source_quote: quote,
                  confidence: 0.96,
                },
              ],
            }),
          },
        },
      ],
      usage: { total_tokens: 120 },
    });

    const idxErr = await indexPageConsumer({ body: { pageId: 'page-4' } } as never);
    expect(idxErr).toBeUndefined();
    expect(decisions.has(decId)).toBe(true);

    // 2. Trigger Jira issue -> queue -> consume checkIssue (and deliver twice for idempotency)
    await onIssueEvent({ eventType: 'avi:jira:created:issue', issue: { key: 'PAY-10' } });
    expect(queuePushes[1]?.queueKey).toBe('drift-check');

    mockRequestJira.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        key: 'PAY-10',
        fields: {
          summary: 'Billing: call Ledger HTTP endpoint directly',
          description: {
            type: 'doc',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'Call POST /ledger directly from Billing.' }] },
            ],
          },
          issuetype: { name: 'Task' },
          status: { name: 'To Do' },
          labels: [],
        },
      }),
    });
    mockChat.mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: JSON.stringify({
              findings: [
                {
                  decision_id: decId,
                  verdict: 'conflict',
                  explanation: 'Direct HTTP call contradicts ADR-004.',
                  suggestion: 'Use Kafka event topic.',
                  confidence: 0.94,
                },
              ],
            }),
          },
        },
      ],
      usage: { total_tokens: 140 },
    });

    await checkIssueConsumer({ body: { issueKey: 'PAY-10' } } as never);
    await checkIssueConsumer({ body: { issueKey: 'PAY-10' } } as never);
    const commentCalls = mockRequestJira.mock.calls.filter(
      (c) => String(c[0]).includes('/comment') && c[1]?.method === 'POST',
    );
    expect(commentCalls).toHaveLength(1);
    expect(findings.size).toBe(1);

    // 3. Move issue to Done -> staleConsumer marks decision possibly_stale and creates 1 owner task
    mockChat.mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: JSON.stringify({
              results: [
                { decision_id: decId, stale: true, reason: 'Shipped REST exception in PAY-10.', confidence: 0.9 },
              ],
            }),
          },
        },
      ],
      usage: { total_tokens: 110 },
    });

    await staleConsumer({ body: { kind: 'issue-done', issueKey: 'PAY-10' } } as never);
    expect(decisions.get(decId)?.status).toBe('possibly_stale');
    const createdTasks = mockRequestJira.mock.calls.filter(
      (c) => c[0] === '/rest/api/3/issue' && c[1]?.method === 'POST',
    );
    expect(createdTasks).toHaveLength(1);
  });

  it('handles 200-page and 100-issue queue bursts including 429 rate-limit retries cleanly (load sanity)', async () => {
    const { enqueuePages } = await import('../../src/handlers/triggers/confluence');
    const pageIds = Array.from({ length: 200 }, (_, i) => `p-${i}`);
    const queuedPages = await enqueuePages(pageIds);
    expect(queuedPages).toBe(200);
    // 200 pages batched cleanly into 4 queue pushes of 50 events each (Forge Event API batch limit = 50)
    expect(queuePushes).toHaveLength(4);

    for (let i = 0; i < 100; i++) {
      await onIssueEvent({ eventType: 'avi:jira:created:issue', issue: { key: `PAY-${i + 1}` } });
    }
    expect(queuePushes).toHaveLength(104);

    // Simulate intermittent 429 rate limit during burst -> consumer returns InvocationError with 120s backoff
    mockRequestConfluence.mockRejectedValueOnce(new Error('429 FORGE_LLMS_USAGE_QUOTA_EXCEEDED'));
    const res = await indexPageConsumer({ body: { pageId: 'p-99' } } as never);
    expect(res).toBeDefined();
    expect((res as { retryAfter?: number }).retryAfter).toBe(120);
  });
});
