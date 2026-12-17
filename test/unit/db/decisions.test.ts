import { describe, expect, it, vi } from 'vitest';
import { decisionIdFor, replacePageDecisions } from '../../../src/db/repo/decisions';
import { mockPrepare } from '../../helpers/forgeMocks';

describe('decision repository deterministic IDs and upserts', () => {
  it('derives stable IDs from pageId and verbatim source_quote regardless of statement rewording', () => {
    const quote = 'The Billing service must never call the Ledger service directly over HTTP or gRPC.';
    const a = decisionIdFor('page-1', quote);
    const b = decisionIdFor('page-1', quote.toLowerCase());
    const c = decisionIdFor('page-2', quote);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });

  it('upserts decisions using source_quote IDs without overwriting status/superseded_by and prunes removed IDs', async () => {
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
          statement: 'Reworded summary: always use Postgres for billing',
          rationale: 'ACID',
          scope: 'billing',
          tags: ['db'],
          source_quote: 'We use PostgreSQL as the system of record for billing.',
          confidence: 0.9,
        },
      ],
    );

    expect(ids).toEqual([decisionIdFor('p-1', 'We use PostgreSQL as the system of record for billing.')]);
    const upsertCall = executed.find((e) => e.query.includes('INSERT INTO decisions'));
    expect(upsertCall?.query).toContain('ON DUPLICATE KEY UPDATE');
    expect(upsertCall?.query).not.toContain('status = VALUES(status)');
    expect(upsertCall?.query).not.toContain('superseded_by = VALUES(superseded_by)');

    const pruneCall = executed.find((e) => e.query.includes('DELETE FROM decisions'));
    expect(pruneCall?.query).toContain('id NOT IN (?)');
    expect(pruneCall?.args).toEqual(['p-1', ids[0]]);

    const clearStaleCall = executed.find((e) => e.query.includes("status = 'active'"));
    expect(clearStaleCall?.query).toContain("AND status = 'possibly_stale'");
    expect(clearStaleCall?.args).toEqual(['p-1']);
  });
});
