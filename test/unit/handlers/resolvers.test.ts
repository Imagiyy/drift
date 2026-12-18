import { describe, expect, it, vi } from 'vitest';
import { resetUsersCache } from '../../../src/atlassian/users';
import { listBylineDecisionsForUser, triggerPageReindexForUser } from '../../../src/handlers/resolvers/byline';
import { getDashboardDataForUser, indexSpacesForUser } from '../../../src/handlers/resolvers/dashboard';
import {
  listIssueFindingsForUser,
  triggerRecheckForUser,
  updateFindingStatusForUser,
} from '../../../src/handlers/resolvers/issuePanel';
import {
  getAdminSettingsForUser,
  indexSpaceFromAdmin,
  saveAdminSettingsForUser,
} from '../../../src/handlers/resolvers/settings';
import { dailyMaintenance } from '../../../src/handlers/scheduled/maintenance';
import { resetSettingsCache } from '../../../src/services/settings';
import { makeDecision, makeFinding } from '../../helpers/factories';
import {
  mockExecuteRaw,
  mockPrepare,
  mockRequestConfluence,
  mockRequestJira,
  mockRequestTeamworkGraph,
  queuePushes,
} from '../../helpers/forgeMocks';

describe('issuePanel resolver authorization and actions', () => {
  it('blocks users who cannot view the Jira issue via asUser()', async () => {
    mockRequestJira.mockResolvedValueOnce({ ok: false, status: 404 });
    await expect(
      listIssueFindingsForUser({}, { extension: { issue: { key: 'SECRET-1' } }, accountId: 'u-1' }),
    ).rejects.toThrow(/not found or not accessible/);
  });

  it('lists enriched findings, updates status with audit row, and queues recheck without calling LLM', async () => {
    const f1 = makeFinding({ id: 'f-1', target_id: 'PAY-5', decision_id: 'd-1' });
    const d1 = makeDecision({
      id: 'd-1',
      page_id: 'p-1',
      space_key: 'ENG',
      source_quote: 'Billing must never call ledger directly',
      page_title: 'ADR-004',
    });

    mockRequestConfluence.mockImplementation(async (url: string) => {
      if (url.includes('/wiki/api/v2/spaces')) {
        return { ok: true, status: 200, json: async () => ({ results: [{ key: 'ENG' }] }) };
      }
      if (url.includes('/wiki/api/v2/pages/p-1')) return { ok: true, status: 200 };
      return { ok: false, status: 404 };
    });

    mockRequestJira.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        key: 'PAY-5',
        fields: {
          summary: 'Test',
          description: null,
          issuetype: { name: 'Task' },
          status: { name: 'To Do' },
          labels: [],
        },
      }),
    });

    const auditCalls: unknown[][] = [];
    mockPrepare.mockImplementation((query?: string) => {
      const bound = {
        execute: vi.fn(async () => {
          if (query?.includes('FROM findings')) return { rows: [f1] };
          if (query?.includes('FROM decisions')) return { rows: [d1] };
          if (query?.includes('UPDATE findings')) return { rows: { affectedRows: 1 } };
          return { rows: [] };
        }),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          if (query?.includes('INSERT INTO audit')) auditCalls.push(args);
          return bound;
        }),
        execute: bound.execute,
      };
    });

    const listed = await listIssueFindingsForUser({}, { extension: { issue: { key: 'PAY-5' } }, accountId: 'u-1' });
    expect(listed.findings).toHaveLength(1);
    expect(listed.findings[0]?.pageTitle).toBe('ADR-004');

    const updated = await updateFindingStatusForUser(
      { findingId: 'f-1', status: 'dismissed' },
      { extension: { issue: { key: 'PAY-5' } }, accountId: 'u-1' },
    );
    expect(updated).toEqual({ ok: true, findingId: 'f-1', status: 'dismissed' });
    expect(auditCalls.some((a) => a.includes('finding.dismissed') && a.includes('u-1'))).toBe(true);

    const queued = await triggerRecheckForUser({}, { extension: { issue: { key: 'PAY-5' } }, accountId: 'u-1' });
    expect(queued).toEqual({ queued: true, issueKey: 'PAY-5' });
    expect(queuePushes).toHaveLength(1);
    expect(queuePushes[0]?.queueKey).toBe('drift-check');
  });

  it('omits findings referencing restricted Confluence decisions from listIssueFindingsForUser', async () => {
    const fVisible = makeFinding({
      id: 'f-vis',
      target_id: 'PAY-5',
      decision_id: 'd-eng',
      decision_statement: 'Visible ENG rule',
    });
    const fSecret = makeFinding({
      id: 'f-sec',
      target_id: 'PAY-5',
      decision_id: 'd-sec',
      decision_statement: 'Confidential SEC rule',
    });
    const dEng = makeDecision({ id: 'd-eng', page_id: 'p-1', space_key: 'ENG' });
    const dSec = makeDecision({ id: 'd-sec', page_id: 'p-sec', space_key: 'SEC' });

    mockRequestJira.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        key: 'PAY-5',
        fields: { summary: 'S', description: null, issuetype: { name: 'Task' }, status: { name: 'To Do' }, labels: [] },
      }),
    });
    mockRequestConfluence.mockImplementation(async (url: string) => {
      if (url.includes('/wiki/api/v2/spaces')) {
        return { ok: true, status: 200, json: async () => ({ results: [{ key: 'ENG' }] }) };
      }
      if (url.includes('/wiki/api/v2/pages/p-1')) return { ok: true, status: 200 };
      return { ok: false, status: 404 };
    });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('FROM findings')) return { rows: [fVisible, fSecret] };
          if (query.includes('FROM decisions')) return { rows: [dEng, dSec] };
          return { rows: [] };
        }),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const listed = await listIssueFindingsForUser({}, { extension: { issue: { key: 'PAY-5' } }, accountId: 'u-1' });
    expect(listed.findings.map((f) => f.id)).toEqual(['f-vis']);
  });

  it('rejects cross-issue finding mutations and invalid issue keys', async () => {
    await expect(listIssueFindingsForUser({ issueKey: 'invalid' }, { accountId: 'u-1' })).rejects.toThrow(
      /Missing or invalid Jira issue key/,
    );

    mockRequestJira.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        key: 'PAY-5',
        fields: {
          summary: 'Test',
          description: null,
          issuetype: { name: 'Task' },
          status: { name: 'To Do' },
          labels: [],
        },
      }),
    });
    mockPrepare.mockImplementation(() => {
      const bound = { execute: vi.fn(async () => ({ rows: [] })) };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    await expect(
      updateFindingStatusForUser(
        { findingId: 'finding-from-other-issue', status: 'dismissed' },
        { extension: { issue: { key: 'PAY-5' } }, accountId: 'u-1' },
      ),
    ).rejects.toThrow(/does not belong to PAY-5/);
  });
});

describe('Confluence byline resolver and daily maintenance', () => {
  it('enforces asUser() page visibility, resolves ownership, and queues page reindex', async () => {
    mockRequestConfluence.mockResolvedValueOnce({ ok: false, status: 403 });
    await expect(listBylineDecisionsForUser({}, { extension: { content: { id: 'p-secret' } } })).rejects.toThrow(
      /not found or not accessible/,
    );

    const dec = makeDecision({
      id: 'd-1',
      page_id: 'p-1',
      status: 'possibly_stale',
      stale_reason: 'PR #14 changed TTL',
    });
    mockRequestConfluence.mockResolvedValue({ ok: true, status: 200 });
    mockRequestJira.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ accountId: 'acc-1', displayName: 'Priya Nair' }),
    });
    mockRequestTeamworkGraph.mockResolvedValueOnce({ ok: false, status: 403 });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('FROM decisions')) return { rows: [dec] };
          if (query.includes('FROM pages'))
            return { rows: [{ page_id: 'p-1', title: 'ADR-001', owner_account_id: 'acc-1' }] };
          return { rows: [] };
        }),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const listed = await listBylineDecisionsForUser({}, { extension: { content: { id: 'p-1' } } });
    expect(listed.ownerName).toBe('Priya Nair');
    expect(listed.decisions[0]).toMatchObject({ status: 'possibly_stale', staleReason: 'PR #14 changed TTL' });

    const queued = await triggerPageReindexForUser({}, { extension: { contentId: 'p-1' } });
    expect(queued).toEqual({ queued: true, pageId: 'p-1' });
    expect(queuePushes[0]?.queueKey).toBe('drift-index');
  });

  it('prunes expired links and ensures stale decision tasks during dailyMaintenance', async () => {
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('DELETE FROM links')) return { rows: { affectedRows: 2 } };
          if (query.includes('DELETE FROM audit')) return { rows: { affectedRows: 1 } };
          if (query.includes('FROM pages')) return { rows: [] };
          if (query.includes("status = 'possibly_stale'")) return { rows: [] };
          return { rows: [] };
        }),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const res = await dailyMaintenance();
    expect(res).toEqual({
      prunedLinks: 2,
      prunedAudits: 1,
      purgedPages: 0,
      refreshedPages: 0,
      staleTasksCreated: 0,
    });
  });

  it('purges deleted Confluence pages, skips repo pages, and caches owner lookups in dailyMaintenance', async () => {
    resetUsersCache();
    const deletedPages: string[] = [];
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('DELETE FROM links')) return { rows: { affectedRows: 0 } };
          if (query.includes('DELETE FROM audit')) return { rows: { affectedRows: 0 } };
          if (query.includes('ORDER BY indexed_at')) {
            return {
              rows: [
                { page_id: '101', space_key: 'ENG', owner_account_id: 'acc-1' },
                { page_id: '102', space_key: 'ENG', owner_account_id: 'acc-1' },
                { page_id: '999', space_key: 'ENG', owner_account_id: 'acc-2' },
                { page_id: 'repo:abc', space_key: 'ws/repo', owner_account_id: '' },
              ],
            };
          }
          if (query.includes('FROM pages WHERE page_id = ?')) {
            return { rows: [{ page_id: '101', owner_account_id: 'acc-1', team_id: '', owner_team_name: '' }] };
          }
          return { rows: [] };
        }),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          if (query.includes('DELETE FROM pages WHERE page_id = ?')) deletedPages.push(String(args[0]));
          return bound;
        }),
        execute: bound.execute,
      };
    });

    mockRequestConfluence.mockImplementation(async (url: string) => {
      if (url.startsWith('/wiki/api/v2/pages?')) {
        return { ok: true, status: 200, json: async () => ({ results: [{ id: '101' }, { id: '102' }] }) };
      }
      if (url.includes('/properties?')) return { ok: false, status: 404 };
      return { ok: false, status: 404 };
    });
    mockRequestJira.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ accountId: 'acc-1', displayName: 'Priya Nair' }),
    });

    const res = await dailyMaintenance();
    expect(res).toMatchObject({ purgedPages: 1, refreshedPages: 2 });
    expect(deletedPages).toEqual(['999']);
    // Shared owner across 101 and 102 triggers only one Jira user lookup.
    expect(mockRequestJira).toHaveBeenCalledTimes(1);
  });
});

describe('Dashboard and Admin Settings resolvers', () => {
  it('filters dashboard decisions by visible Confluence spaces and returns KPI metrics', async () => {
    resetUsersCache();
    resetSettingsCache();

    const visibleDec = makeDecision({
      id: 'd-eng',
      page_id: 'p-1',
      space_key: 'ENG',
      owner_account_id: 'acc-1',
      status: 'active',
    });
    const restrictedSameSpaceDec = makeDecision({
      id: 'd-eng-priv',
      page_id: 'p-eng-priv',
      space_key: 'ENG',
      owner_account_id: 'acc-1',
      status: 'active',
    });
    const secretDec = makeDecision({
      id: 'd-sec',
      page_id: 'p-secret',
      space_key: 'SEC',
      owner_account_id: 'acc-2',
      status: 'possibly_stale',
    });

    mockExecuteRaw
      .mockResolvedValueOnce({ rows: [{ n: 3 }] })
      .mockResolvedValueOnce({
        rows: [
          { status: 'active', n: 2 },
          { status: 'possibly_stale', n: 1 },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          { status: 'open', verdict: 'conflict', n: 1 },
          { status: 'dismissed', verdict: 'risk', n: 1 },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          { decision_id: 'd-eng', status: 'open', verdict: 'conflict', n: 1 },
          { decision_id: 'd-eng', status: 'dismissed', verdict: 'risk', n: 1 },
          { decision_id: 'd-sec', status: 'open', verdict: 'conflict', n: 4 },
        ],
      });

    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('FROM decisions')) return { rows: [visibleDec, restrictedSameSpaceDec, secretDec] };
          if (query.includes('FROM pages')) {
            return {
              rows: [
                { page_id: 'p-1', space_key: 'ENG' },
                { page_id: 'p-eng-priv', space_key: 'ENG' },
                { page_id: 'p-secret', space_key: 'SEC' },
              ],
            };
          }
          return { rows: [] };
        }),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    mockRequestConfluence.mockImplementation(async (url: string) => {
      if (url.includes('/wiki/api/v2/spaces')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ results: [{ id: 'sp-1', key: 'ENG', name: 'Engineering' }] }),
        };
      }
      if (url.startsWith('/wiki/api/v2/pages?')) {
        return { ok: true, status: 200, json: async () => ({ results: [{ id: 'p-1' }] }) };
      }
      if (url.includes('/wiki/api/v2/pages/p-1')) return { ok: true, status: 200 };
      if (url.includes('/wiki/api/v2/pages/p-eng-priv')) return { ok: false, status: 404 };
      return { ok: false, status: 404 };
    });
    mockRequestJira.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ accountId: 'acc-1', displayName: 'Priya Nair' }),
    });

    const dash = await getDashboardDataForUser();
    expect(dash.metrics.pages).toBe(1);
    expect(dash.metrics.activeDecisions).toBe(1);
    expect(dash.metrics.staleDecisions).toBe(0);
    expect(dash.metrics.openConflicts).toBe(1);
    expect(dash.metrics.dismissalRate).toBe(0.5);
    expect(dash.metrics.findingsByDecision['d-sec']).toBeUndefined();
    expect(dash.decisions.map((d) => d.id)).toEqual(['d-eng']);
    expect(dash.decisions[0]).toMatchObject({ ownerName: 'Priya Nair', openFindings: 1, dismissedFindings: 1 });
  });

  it('fails closed on dashboard when Confluence space lookup errors', async () => {
    const confDec = makeDecision({ id: 'd-conf', page_id: 'p-1', space_key: 'ENG' });
    mockExecuteRaw
      .mockResolvedValueOnce({ rows: [{ n: 1 }] })
      .mockResolvedValueOnce({ rows: [{ status: 'active', n: 1 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => (query.includes('FROM decisions') ? { rows: [confDec] } : { rows: [] })),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });
    mockRequestConfluence.mockRejectedValueOnce(new Error('500 Confluence error'));

    const dash = await getDashboardDataForUser();
    expect(dash.decisions).toEqual([]);
  });

  it('hides Confluence-space decisions when caller can view zero Confluence spaces', async () => {
    const confDec = makeDecision({ id: 'd-sec', page_id: 'p-sec', space_key: 'SEC' });
    const repoDec = makeDecision({
      id: 'd-repo',
      page_id: 'repo:abc12345',
      space_key: 'ws/repo',
      source_kind: 'repo',
    });

    mockExecuteRaw
      .mockResolvedValueOnce({ rows: [{ n: 2 }] })
      .mockResolvedValueOnce({ rows: [{ status: 'active', n: 2 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => (query.includes('FROM decisions') ? { rows: [confDec, repoDec] } : { rows: [] })),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });
    mockRequestConfluence.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ results: [] }),
    });

    const dash = await getDashboardDataForUser();
    expect(dash.decisions.map((d) => d.id)).toEqual(['d-repo']);
  });

  it('queues Confluence onboarding space pages using asUser visibility', async () => {
    await expect(indexSpacesForUser({ spaceKeys: ['bad key!'] })).rejects.toThrow(/Select at least one/);

    mockRequestConfluence
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ results: [{ id: 'sp-1' }] }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ results: [{ id: 'p-10' }, { id: 'p-11' }] }),
      });

    const res = await indexSpacesForUser({ spaceKeys: ['ENG'] });
    expect(res).toEqual({ queuedPages: 2, spaces: ['ENG'] });
    expect(queuePushes[0]?.queueKey).toBe('drift-index');

    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () =>
          query.includes('FROM settings')
            ? {
                rows: [
                  {
                    id: 'default',
                    watched_spaces: 'ENG',
                    min_finding_confidence: 0.7,
                    min_decision_confidence: 0.5,
                    comment_mode: 'comment',
                    extract_model: 'claude-haiku-5-5',
                    check_model: 'claude-sonnet-5-5',
                    updated_at: '2026-12-17 00:00:00',
                  },
                ],
              }
            : { rows: [] },
        ),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });
    await expect(indexSpacesForUser({ spaceKeys: ['HR'] })).rejects.toThrow(/watched spaces/);
  });

  it('enforces Jira ADMINISTER check and validates/persists settings updates', async () => {
    resetSettingsCache();
    mockRequestJira.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ permissions: { ADMINISTER: { havePermission: false } } }),
    });
    await expect(getAdminSettingsForUser()).rejects.toThrow(/Only Jira administrators/);

    mockRequestJira.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ permissions: { ADMINISTER: { havePermission: true } } }),
    });
    mockRequestConfluence.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ results: [{ id: 'sp-1', key: 'ENG', name: 'Engineering' }] }),
    });
    mockExecuteRaw
      .mockResolvedValueOnce({ rows: [{ n: 7 }] })
      .mockResolvedValueOnce({ rows: [{ n: 26 }] })
      .mockResolvedValueOnce({ rows: [{ n: 2 }] });

    const boundCalls: unknown[][] = [];
    mockPrepare.mockImplementation(() => {
      const bound = { execute: vi.fn(async () => ({ rows: [] })) };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          boundCalls.push(args);
          return bound;
        }),
        execute: bound.execute,
      };
    });

    const adminData = await getAdminSettingsForUser();
    expect(adminData.stats).toEqual({ pages: 7, decisions: 26, openFindings: 2 });

    await expect(saveAdminSettingsForUser({ minFindingConfidence: 1.5 }, { accountId: 'admin-1' })).rejects.toThrow(
      /between 0.10 and 0.99/,
    );
    await expect(
      saveAdminSettingsForUser({ extractModel: 'gpt-not-allowed' }, { accountId: 'admin-1' }),
    ).rejects.toThrow(/Unsupported extract model/);

    const saved = await saveAdminSettingsForUser(
      {
        watchedSpaces: ['ENG'],
        commentMode: 'panel-only',
        minFindingConfidence: 0.8,
        extractModel: 'claude-haiku-5-5',
        checkModel: 'claude-sonnet-5-5',
      },
      { accountId: 'admin-1' },
    );
    expect(saved.commentMode).toBe('panel-only');
    expect(saved.watchedSpaces).toEqual(['ENG']);
    expect(saved.minFindingConfidence).toBe(0.8);
    expect(boundCalls.some((args) => args.includes('settings.updated') && args.includes('admin-1'))).toBe(true);

    mockRequestConfluence
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ results: [{ id: 'sp-1' }] }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ results: [{ id: 'p-1' }] }) });
    const indexed = await indexSpaceFromAdmin({ spaceKey: 'ENG' });
    expect(indexed).toEqual({ queuedPages: 1, spaceKey: 'ENG' });
  });
});
