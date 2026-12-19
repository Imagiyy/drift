import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetUsersCache } from '../../../src/atlassian/users';
import { resolvePageOwnership } from '../../../src/services/ownership';
import { mockPrepare, mockRequestJira, mockRequestTeamworkGraph } from '../../helpers/forgeMocks';

describe('ownership service (Teamwork Graph + REST fallback)', () => {
  beforeEach(() => {
    resetUsersCache();
  });

  it('resolves page owner via REST and team via Teamwork Graph when user context is active', async () => {
    const queries: Array<{ query: string; args: unknown[] }> = [];
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('FROM pages')) {
            return {
              rows: [
                {
                  page_id: 'p-1',
                  title: 'ADR-001',
                  url: 'https://site/wiki/p-1',
                  owner_account_id: 'acc-1',
                  team_id: '',
                  owner_team_name: '',
                },
              ],
            };
          }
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

    mockRequestJira.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ accountId: 'acc-1', displayName: 'Priya Nair' }),
    });
    let twgQuery = '';
    mockRequestTeamworkGraph.mockImplementationOnce(async (query: string) => {
      twgQuery = query;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            atlassianUserInTeams: {
              edges: [
                {
                  node: { id: 'team-plat', displayName: 'Platform Engineering' },
                },
              ],
            },
          },
        }),
      };
    });

    const own = await resolvePageOwnership('p-1', { useTwg: true });
    expect(twgQuery).toContain('atlassianUserInTeams');
    expect(twgQuery).toMatch(/query\s+[a-z]{3,}_[a-zA-Z]{4,}\b/);
    expect(twgQuery).not.toContain('cypherQuery');
    expect(own).toEqual({
      pageId: 'p-1',
      owner: { accountId: 'acc-1', displayName: 'Priya Nair' },
      team: { id: 'team-plat', name: 'Platform Engineering' },
      source: 'twg',
    });
    expect(queries.some((q) => q.query.includes('UPDATE pages SET team_id'))).toBe(true);
    expect(queries.some((q) => q.query.includes('INSERT INTO links'))).toBe(true);
  });

  it('reuses request-scoped userCache across multiple pages with the same owner', async () => {
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('FROM pages')) {
            return {
              rows: [{ page_id: 'p-a', owner_account_id: 'acc-shared', team_id: '', owner_team_name: '' }],
            };
          }
          return { rows: [] };
        }),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });
    mockRequestJira.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ accountId: 'acc-shared', displayName: 'Shared Owner' }),
    });

    const userCache = new Map();
    await resolvePageOwnership('p-a', { useTwg: false, userCache });
    await resolvePageOwnership('p-a', { useTwg: false, userCache });
    expect(mockRequestJira).toHaveBeenCalledTimes(1);
  });

  it('falls back gracefully to REST owner when Teamwork Graph fails or runs headless', async () => {
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('FROM pages')) {
            return {
              rows: [
                {
                  page_id: 'p-2',
                  title: 'ADR-004',
                  url: 'https://site/wiki/p-2',
                  owner_account_id: 'acc-2',
                  team_id: '',
                  owner_team_name: '',
                },
              ],
            };
          }
          return { rows: [] };
        }),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    mockRequestJira.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ accountId: 'acc-2', displayName: 'Alex Kim' }),
    });
    mockRequestTeamworkGraph.mockRejectedValueOnce(new Error('No user context'));

    const own = await resolvePageOwnership('p-2', { useTwg: true });
    expect(own).toEqual({
      pageId: 'p-2',
      owner: { accountId: 'acc-2', displayName: 'Alex Kim' },
      team: undefined,
      source: 'rest',
    });
  });

  it('uses cached team link when already present within TTL', async () => {
    mockPrepare.mockImplementation((query = '') => {
      const bound = {
        execute: vi.fn(async () => {
          if (query.includes('FROM pages')) {
            return {
              rows: [
                {
                  page_id: 'p-3',
                  title: 'API guidelines',
                  url: 'https://site/wiki/p-3',
                  owner_account_id: 'acc-3',
                  team_id: 'team-core',
                  owner_team_name: 'Core API',
                },
              ],
            };
          }
          if (query.includes('FROM links')) {
            return {
              rows: [
                {
                  from_kind: 'page',
                  from_id: 'p-3',
                  to_kind: 'team',
                  to_id: 'team-core',
                  to_title: 'Core API',
                  relation: 'owned_by_team',
                  source: 'twg',
                },
              ],
            };
          }
          return { rows: [] };
        }),
      };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });
    mockRequestJira.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ accountId: 'acc-3', displayName: 'Samira' }),
    });

    const own = await resolvePageOwnership('p-3', { useTwg: true });
    expect(own?.source).toBe('cache');
    expect(own?.team).toEqual({ id: 'team-core', name: 'Core API' });
    expect(mockRequestTeamworkGraph).not.toHaveBeenCalled();
  });
});
