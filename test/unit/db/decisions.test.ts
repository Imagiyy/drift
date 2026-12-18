import { describe, expect, it, vi } from 'vitest';
import { decisionIdFor, replacePageDecisions } from '../../../src/db/repo/decisions';
import { ensureSchema, resetSchemaCache } from '../../../src/db/schema';
import { mockGetAppContext, mockMigrationRunner, mockPrepare } from '../../helpers/forgeMocks';

describe('schema isolation across Forge installations', () => {
  it('runs migrations independently per installationId and refuses to share readiness across sites', async () => {
    resetSchemaCache();
    mockGetAppContext.mockReturnValue({ installationAri: { installationId: 'install-site-a' } });
    await ensureSchema();
    await ensureSchema();
    expect(mockMigrationRunner.run).toHaveBeenCalledTimes(1);

    mockGetAppContext.mockReturnValue({ installationAri: { installationId: 'install-site-b' } });
    await ensureSchema();
    expect(mockMigrationRunner.run).toHaveBeenCalledTimes(2);
  });
});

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

  it('preserves untouched possibly_stale on normal re-index, resolves pruned findings, and clears stale only on explicit review', async () => {
    const executed: Array<{ query: string; args: unknown[] }> = [];
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () =>
          query.includes('SELECT id FROM decisions') ? { rows: [{ id: 'removed-dec-id' }] } : { rows: [] },
        ),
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

    const resolvePruned = executed.find((e) => e.query.includes("resolved_by = 'decision-removed'"));
    expect(resolvePruned?.args).toEqual(['removed-dec-id']);

    const pruneCall = executed.find((e) => e.query.includes('DELETE FROM decisions'));
    expect(pruneCall?.query).toContain('id NOT IN (?)');
    expect(pruneCall?.args).toEqual(['p-1', ids[0]]);

    // Normal save does NOT clear untouched possibly_stale rows.
    expect(executed.some((e) => e.query.includes("status = 'active'"))).toBe(false);

    // Explicit clearAllStale=true clears remaining possibly_stale rows on that page.
    await replacePageDecisions(
      {
        page_id: 'p-1',
        title: 'ADR-001',
        space_key: 'ENG',
        version: 3,
        content_hash: 'abcd1235',
        url: 'https://x/wiki/p-1',
        owner_account_id: 'acc-1',
      },
      [
        {
          statement: 'Always use Postgres for billing',
          rationale: 'ACID',
          scope: 'billing',
          tags: ['db'],
          source_quote: 'We use PostgreSQL as the system of record for billing.',
          confidence: 0.9,
        },
      ],
      { clearAllStale: true },
    );
    const clearStaleCall = executed.find((e) => e.query.includes("status = 'active'"));
    expect(clearStaleCall?.query).toContain("AND status = 'possibly_stale'");
    expect(clearStaleCall?.args).toEqual(['p-1']);
  });
});
