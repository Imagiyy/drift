import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InvocationError } from '@forge/events';
import { checkPullRequestConsumer } from '../../src/handlers/consumers/checkPullRequest';
import { mergeCheck, onPullRequestEvent } from '../../src/handlers/triggers/bitbucket';
import { resetSettingsCache } from '../../src/services/settings';
import { mockChat, mockExecuteRaw, mockPrepare, mockRequestBitbucket, queuePushes } from '../helpers/forgeMocks';

describe('integration: Bitbucket PR trigger -> consumer -> comment & merge check gate', () => {
  beforeEach(() => {
    resetSettingsCache();
  });

  it('queues PR event, indexes in-repo ADR, posts PR finding, and blocks mergeCheck until dismissed', async () => {
    const findings = new Map<string, Record<string, unknown>>();
    const checks = new Map<string, string>();
    const decisions = new Map<string, Record<string, unknown>>();

    mockExecuteRaw.mockResolvedValue({ rows: [] });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        args: [] as unknown[],
        execute: vi.fn(async (): Promise<{ rows: unknown }> => {
          if (query.includes('SELECT content_hash FROM issue_checks')) {
            const h = checks.get(String(bound.args[0]));
            return { rows: h ? [{ content_hash: h }] : [] };
          }
          if (query.includes('INSERT INTO issue_checks')) {
            checks.set(String(bound.args[0]), String(bound.args[1]));
            return { rows: { affectedRows: 1 } };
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
              status: 'active',
              source_kind: 'repo',
              page_title: 'ADR-001',
              page_url: 'https://bitbucket.org/ws/lumen-payments/src/main/docs/decisions/0001.md',
              owner_account_id: '',
            });
            return { rows: { affectedRows: 1 } };
          }
          if (query.includes('FROM decisions')) {
            return { rows: Array.from(decisions.values()) };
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
          if (query.includes('INSERT IGNORE INTO audit')) return { rows: { affectedRows: 1 } };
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

    await onPullRequestEvent({
      eventType: 'avi:bitbucket:created:pullrequest',
      workspace: { slug: 'ws' },
      repository: { slug: 'lumen-payments' },
      pullrequest: { id: 12 },
    });
    expect(queuePushes[0]?.queueKey).toBe('drift-pr');

    const adrQuote = 'New services must not introduce MongoDB or any other document database for transactional data.';
    mockRequestBitbucket
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 12,
          title: 'PAY-2: Add MongoDB client',
          state: 'OPEN',
          source: { branch: { name: 'feat/PAY-2-mongo' }, commit: { hash: 'sha1' } },
          destination: { branch: { name: 'main' } },
          links: { html: { href: 'https://bitbucket.org/ws/lumen-payments/pull-requests/12' } },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          'diff --git a/onboarding/store.ts b/onboarding/store.ts\n--- a/onboarding/store.ts\n+++ b/onboarding/store.ts\n@@ -1 +1 @@\n+import { MongoClient } from "mongodb";',
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ values: [{ path: 'docs/decisions/0001.md', type: 'commit_file' }] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => `# ADR-001\n\n${adrQuote}`,
      })
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => '' })
      .mockResolvedValueOnce({ ok: true, status: 201, text: async () => '{}' });

    // Extract ADR LLM call, then Check PR diff LLM call
    mockChat.mockImplementationOnce(async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({
              decisions: [
                {
                  statement: 'No MongoDB for transactional data',
                  rationale: 'PostgreSQL is system of record',
                  scope: 'database',
                  tags: ['postgres', 'mongodb'],
                  source_quote: adrQuote,
                  confidence: 0.95,
                },
              ],
            }),
          },
        },
      ],
      usage: { total_tokens: 100 },
    }));

    mockChat.mockImplementationOnce(async () => {
      const decId = Array.from(decisions.keys())[0]!;
      return {
        choices: [
          {
            message: {
              content: JSON.stringify({
                findings: [
                  {
                    decision_id: decId,
                    verdict: 'conflict',
                    explanation: 'Imports mongodb client.',
                    suggestion: 'Use PostgreSQL JSONB.',
                    confidence: 0.94,
                  },
                ],
              }),
            },
          },
        ],
        usage: { total_tokens: 120 },
      };
    });

    const consumerRes = await checkPullRequestConsumer({
      body: { workspace: 'ws', repoSlug: 'lumen-payments', prId: 12 },
    } as never);
    expect(consumerRes).toBeUndefined();
    expect(findings.size).toBe(1); // recorded for bitbucket-pr in Bitbucket install SQL

    const blocked = await mergeCheck({
      workspace: { slug: 'ws' },
      repository: { slug: 'lumen-payments' },
      pullrequest: { id: 12 },
    });
    expect(blocked.success).toBe(false);

    // After dismissing the PR finding, mergeCheck passes
    for (const f of findings.values()) {
      if (f.target_type === 'bitbucket-pr') f.status = 'dismissed';
    }
    const allowed = await mergeCheck({
      workspace: { slug: 'ws' },
      repository: { slug: 'lumen-payments' },
      pullrequest: { id: 12 },
    });
    expect(allowed.success).toBe(true);
  });

  it('returns InvocationError when Bitbucket API throws during PR consumer run', async () => {
    mockRequestBitbucket.mockRejectedValueOnce(new Error('429 rate limited'));
    const err = await checkPullRequestConsumer({
      body: { workspace: 'ws', repoSlug: 'lumen-payments', prId: 99 },
    } as never);
    expect(err).toBeInstanceOf(InvocationError);
  });
});
