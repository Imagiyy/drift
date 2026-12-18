import { describe, expect, it, vi } from 'vitest';
import { pruneOldAudits } from '../../../src/db/repo/audit';
import { decisionIdFor, replacePageDecisions } from '../../../src/db/repo/decisions';
import { claimFinding, reportedDecisionIds, resolveObsoleteOpenFindings } from '../../../src/db/repo/findings';
import { deletePage } from '../../../src/db/repo/pages';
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

  it('skips DDL migrationRunner.run() when SELECT name FROM __migrations shows all migrations applied', async () => {
    resetSchemaCache();
    mockGetAppContext.mockReturnValue({ installationAri: { installationId: 'install-warm' } });
    const allMigrations = [
      'v001_pages',
      'v002_decisions',
      'v003_findings',
      'v004_settings',
      'v005_audit',
      'v006_links',
      'v007_decisions_lifecycle',
      'v008_issue_checks',
      'v009_findings_context',
      'v009b_findings_target_status_idx',
      'v010_pages_team',
      'v011_settings_stale_project',
      'v012_issue_checks_coverage',
    ];
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () =>
          query.includes('FROM __migrations') ? { rows: allMigrations.map((name) => ({ name })) } : { rows: [] },
        ),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    await ensureSchema();
    expect(mockMigrationRunner.run).not.toHaveBeenCalled();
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

  it('reopens auto-recheck and decision-removed findings in claimFinding while preserving user dismissals and pruning old bridge audits', async () => {
    const queries: Array<{ query: string; args: unknown[] }> = [];
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('INSERT IGNORE INTO findings')) return { rows: { affectedRows: 0 } };
          if (query.includes('UPDATE findings')) return { rows: { affectedRows: 1 } };
          if (query.includes('DELETE FROM audit')) return { rows: { affectedRows: 3 } };
          if (query.includes('SELECT decision_id FROM findings')) return { rows: [{ decision_id: 'd-kept' }] };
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

    const claimed = await claimFinding({
      target_type: 'jira',
      target_id: 'PAY-1',
      decision_id: 'd-1',
      decision_statement: 'No direct calls',
      verdict: 'conflict',
      explanation: 'Direct HTTP call returns',
      suggestion: 'Use Kafka',
      confidence: 0.9,
    });
    expect(claimed.claimed).toBe(true);
    const reopenQuery = queries.find(
      (q) =>
        q.query.includes("resolved_by IN ('auto-recheck', 'decision-removed')") && q.query.includes('UPDATE findings'),
    );
    expect(reopenQuery).toBeDefined();

    await resolveObsoleteOpenFindings('bitbucket-pr', 'ws/repo#1', ['d-keep']);
    const autoResolve = queries.find((q) => q.query.includes("SET status = 'resolved', resolved_by = 'auto-recheck'"));
    expect(autoResolve?.query).toContain('decision_id NOT IN (?)');
    expect(autoResolve?.args).toEqual(['bitbucket-pr', 'ws/repo#1', 'd-keep']);

    const reported = await reportedDecisionIds('jira', 'PAY-1');
    expect(reported.has('d-kept')).toBe(true);
    expect(
      queries.some((q) =>
        q.query.includes("NOT (status = 'resolved' AND resolved_by IN ('auto-recheck', 'decision-removed'))"),
      ),
    ).toBe(true);

    const pruned = await pruneOldAudits('bridge.webhook_seen', '2026-12-17 00:00:00');
    expect(pruned).toBe(3);
  });

  it('deletePage removes links using collected decision ids instead of a post-delete subquery', async () => {
    const queries: Array<{ query: string; args: unknown[] }> = [];
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () =>
          query.includes('SELECT id FROM decisions WHERE page_id = ?')
            ? { rows: [{ id: 'd-1' }, { id: 'd-2' }] }
            : { rows: [] },
        ),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          queries.push({ query, args });
          return bound;
        }),
        execute: bound.execute,
      };
    });

    await deletePage('page-42');
    const linkDelete = queries.find((q) => q.query.includes('DELETE FROM links'));
    expect(linkDelete).toBeDefined();
    expect(linkDelete?.query).not.toContain('SELECT id FROM decisions');
    expect(linkDelete?.args).toEqual(['page-42', 'page-42', 'd-1', 'd-2', 'd-1', 'd-2']);
  });
});
