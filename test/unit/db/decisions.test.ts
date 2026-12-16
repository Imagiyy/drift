import { describe, expect, it, vi } from 'vitest';
import { decisionIdFor, replacePageDecisions } from '../../../src/db/repo/decisions';
import { mockPrepare } from '../../helpers/forgeMocks';

describe('decision repository deterministic IDs and upserts', () => {
  it('derives stable IDs invariant to punctuation and casing, and scoped to pageId', () => {
    const a = decisionIdFor('page-1', 'Billing must NEVER call Ledger directly!');
    const b = decisionIdFor('page-1', 'billing must never call ledger directly');
    const c = decisionIdFor('page-2', 'billing must never call ledger directly');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });

  it('upserts decisions without overwriting status/superseded_by and prunes only removed IDs', async () => {
    const executed: Array<{ query: string; args: unknown[] }> = [];
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => ({ rows: [] })),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          executed.push({ query, args });
          return bound;
        }),
        execute: bound.execute,
      };
    });

    const ids = await replacePageDecisions(
      {
        page_id: 'p-1',
        title: 'ADR-001',
        space_key: 'ENG',
        version: 2,
        content_hash: 'abcd1234',
        url: 'https://x/wiki/p-1',
        owner_account_id: 'acc-1',
      },
      [
        {
          statement: 'Use PostgreSQL for billing',
          rationale: 'ACID',
          scope: 'billing',
          tags: ['db'],
          source_quote: 'Use PostgreSQL for billing',
          confidence: 0.9,
        },
      ],
    );

    expect(ids).toEqual([decisionIdFor('p-1', 'Use PostgreSQL for billing')]);
    const upsertCall = executed.find((e) => e.query.includes('INSERT INTO decisions'));
    expect(upsertCall?.query).toContain('ON DUPLICATE KEY UPDATE');
    expect(upsertCall?.query).not.toContain('status = VALUES(status)');
    expect(upsertCall?.query).not.toContain('superseded_by = VALUES(superseded_by)');

    const pruneCall = executed.find((e) => e.query.includes('DELETE FROM decisions'));
    expect(pruneCall?.query).toContain('id NOT IN (?)');
    expect(pruneCall?.args).toEqual(['p-1', ids[0]]);
  });
});
