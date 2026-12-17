import Resolver from '@forge/resolver';
import { type ConfluenceSpaceSummary, listSpacePageIds, listSpacesWithStatus } from '../../atlassian/confluence';
import { getUserProfile } from '../../atlassian/users';
import * as repo from '../../db/repo';
import type { DashboardMetrics } from '../../db/repo';
import { errMessage, log } from '../../lib/log';
import { getSettings } from '../../services/settings';
import type { DecisionStatus } from '../../types/decision';
import { enqueuePages } from '../triggers/confluence';

export interface DashboardDecisionRow {
  id: string;
  statement: string;
  rationale: string;
  scope: string;
  quote: string;
  status: DecisionStatus;
  staleReason?: string;
  pageId: string;
  pageTitle: string;
  pageUrl: string;
  spaceKey: string;
  ownerAccountId?: string;
  ownerName?: string;
  teamName?: string;
  openFindings: number;
  dismissedFindings: number;
  resolvedFindings: number;
  confidence: number;
}

export interface DashboardData {
  metrics: DashboardMetrics;
  decisions: DashboardDecisionRow[];
  spaces: ConfluenceSpaceSummary[];
  watchedSpaces: string[];
}

export async function getDashboardDataForUser(): Promise<DashboardData> {
  const [metrics, rawDecisions, spaceResult, settings] = await Promise.all([
    repo.dashboardMetrics(),
    repo.listDecisions(500, true),
    listSpacesWithStatus(true, 100),
    getSettings(),
  ]);

  const visibleSpaces = spaceResult.spaces;
  const visibleSpaceKeys = new Set(visibleSpaces.map((s) => s.key));
  const filteredDecisions = spaceResult.available
    ? rawDecisions.filter(
        (d) =>
          !d.space_key ||
          d.page_id.startsWith('repo:') ||
          d.source_kind === 'repo' ||
          visibleSpaceKeys.has(d.space_key),
      )
    : rawDecisions;

  const ownerNames = new Map<string, string | undefined>();
  const uniqueOwners = Array.from(new Set(filteredDecisions.map((d) => d.owner_account_id).filter(Boolean))).slice(
    0,
    40,
  );
  await Promise.all(
    uniqueOwners.map(async (accountId) => {
      const profile = await getUserProfile(accountId);
      ownerNames.set(accountId, profile?.displayName);
    }),
  );

  const decisions: DashboardDecisionRow[] = filteredDecisions.map((d) => {
    const counts = metrics.findingsByDecision[d.id] ?? { open: 0, dismissed: 0, resolved: 0 };
    return {
      id: d.id,
      statement: d.statement,
      rationale: d.rationale,
      scope: d.scope,
      quote: d.source_quote,
      status: d.status ?? 'active',
      staleReason: d.stale_reason ?? undefined,
      pageId: d.page_id,
      pageTitle: d.page_title,
      pageUrl: d.page_url,
      spaceKey: d.space_key ?? '',
      ownerAccountId: d.owner_account_id || undefined,
      ownerName: d.owner_account_id ? ownerNames.get(d.owner_account_id) : undefined,
      teamName: d.owner_team_name || undefined,
      openFindings: counts.open,
      dismissedFindings: counts.dismissed,
      resolvedFindings: counts.resolved,
      confidence: d.confidence,
    };
  });

  return {
    metrics,
    decisions,
    spaces: visibleSpaces,
    watchedSpaces: settings.watchedSpaces,
  };
}

export async function indexSpacesForUser(
  payload: Record<string, unknown> | undefined,
): Promise<{ queuedPages: number; spaces: string[] }> {
  const rawKeys = Array.isArray(payload?.spaceKeys)
    ? payload.spaceKeys
    : typeof payload?.spaceKey === 'string'
      ? payload.spaceKey.split(',')
      : [];
  const spaceKeys = Array.from(
    new Set(
      rawKeys
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim())
        .filter((s) => /^[a-zA-Z0-9_-]{1,255}$/.test(s)),
    ),
  ).slice(0, 10);

  if (spaceKeys.length === 0) {
    throw new Error('Select at least one valid Confluence space key to index.');
  }

  let queuedPages = 0;
  for (const key of spaceKeys) {
    // Use asUser() so users can only index Confluence spaces they have access to.
    const pageIds = await listSpacePageIds(key, 500, true);
    if (pageIds.length > 0) {
      queuedPages += await enqueuePages(pageIds);
    }
  }

  log.info('dashboard.index_spaces.queued', { spaces: spaceKeys, queuedPages });
  return { queuedPages, spaces: spaceKeys };
}

const resolver = new Resolver();

resolver.define('getDashboardData', async () => {
  try {
    return await getDashboardDataForUser();
  } catch (e) {
    log.error('resolver.dashboard.load.failed', { error: errMessage(e) });
    throw e;
  }
});

resolver.define('indexSpaces', async ({ payload }) => {
  try {
    return await indexSpacesForUser(payload as Record<string, unknown>);
  } catch (e) {
    log.error('resolver.dashboard.index_spaces.failed', { error: errMessage(e) });
    throw e;
  }
});

export const dashboardResolver = resolver.getDefinitions();
