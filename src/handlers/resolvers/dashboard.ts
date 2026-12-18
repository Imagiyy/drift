import Resolver from '@forge/resolver';
import {
  type ConfluenceSpaceSummary,
  filterAccessiblePageIdsAsUser,
  listSpacePageIds,
  listSpacesWithStatus,
} from '../../atlassian/confluence';
import { getUserProfile } from '../../atlassian/users';
import * as repo from '../../db/repo';
import type { DashboardMetrics } from '../../db/repo';
import { errMessage, log } from '../../lib/log';
import { getSettings } from '../../services/settings';
import { isRepoDecision } from '../../services/visibility';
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
  const [metrics, rawDecisions, rawPages, spaceResult, settings] = await Promise.all([
    repo.dashboardMetrics(),
    repo.listDecisions(500, true),
    repo.listPages(2000),
    listSpacesWithStatus(true),
    getSettings(),
  ]);

  const visibleSpaces = spaceResult.spaces;
  const visibleSpaceKeys = spaceResult.available ? new Set(visibleSpaces.map((s) => s.key)) : new Set<string>();
  const spaceVisiblePages = rawPages.filter(
    (p) => isRepoDecision(p) || (Boolean(p.space_key) && visibleSpaceKeys.has(p.space_key)),
  );
  const spaceVisibleDecisions = rawDecisions.filter(
    (d) => isRepoDecision(d) || Boolean(d.space_key && visibleSpaceKeys.has(d.space_key)),
  );

  const confluencePageIds = Array.from(
    new Set([
      ...spaceVisiblePages.filter((p) => !isRepoDecision(p)).map((p) => p.page_id),
      ...spaceVisibleDecisions.filter((d) => !isRepoDecision(d)).map((d) => d.page_id),
    ]),
  );
  const accessiblePageIds =
    confluencePageIds.length > 0 ? await filterAccessiblePageIdsAsUser(confluencePageIds) : new Set<string>();

  const visiblePages = spaceVisiblePages.filter((p) => isRepoDecision(p) || accessiblePageIds.has(p.page_id));
  const filteredDecisions = spaceVisibleDecisions.filter((d) => isRepoDecision(d) || accessiblePageIds.has(d.page_id));

  // Resolvers have a short timeout: cap display-name lookups and tolerate individual failures.
  // Owners past the cap fall back to their account id in the UI.
  const MAX_OWNER_LOOKUPS = 100;
  const ownerNames = new Map<string, string | undefined>();
  const uniqueOwners = Array.from(new Set(filteredDecisions.map((d) => d.owner_account_id).filter(Boolean))).slice(
    0,
    MAX_OWNER_LOOKUPS,
  );
  for (let i = 0; i < uniqueOwners.length; i += 20) {
    await Promise.all(
      uniqueOwners.slice(i, i + 20).map(async (accountId) => {
        const profile = await getUserProfile(accountId).catch(() => undefined);
        ownerNames.set(accountId, profile?.displayName);
      }),
    );
  }

  let activeDecisions = 0;
  let staleDecisions = 0;
  let supersededDecisions = 0;
  let openFindings = 0;
  let openConflicts = 0;
  let dismissedFindings = 0;
  let resolvedFindings = 0;
  const visibleFindingsByDecision: DashboardMetrics['findingsByDecision'] = {};

  const decisions: DashboardDecisionRow[] = filteredDecisions.map((d) => {
    const counts = metrics.findingsByDecision[d.id] ?? {
      open: 0,
      openConflicts: 0,
      dismissed: 0,
      resolved: 0,
    };
    const openConflictsCount = counts.openConflicts ?? 0;

    if (d.status === 'possibly_stale') staleDecisions++;
    else if (d.status === 'superseded') supersededDecisions++;
    else activeDecisions++;

    openFindings += counts.open;
    openConflicts += openConflictsCount;
    dismissedFindings += counts.dismissed;
    resolvedFindings += counts.resolved;
    if (metrics.findingsByDecision[d.id]) {
      visibleFindingsByDecision[d.id] = {
        open: counts.open,
        openConflicts: openConflictsCount,
        dismissed: counts.dismissed,
        resolved: counts.resolved,
      };
    }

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

  const totalFindings = openFindings + dismissedFindings + resolvedFindings;
  const dismissalRate = totalFindings > 0 ? Number((dismissedFindings / totalFindings).toFixed(3)) : 0;
  const visiblePageCount = Math.max(visiblePages.length, new Set(filteredDecisions.map((d) => d.page_id)).size);
  const scopedMetrics: DashboardMetrics = {
    pages: visiblePageCount,
    activeDecisions,
    staleDecisions,
    supersededDecisions,
    openFindings,
    openConflicts,
    dismissedFindings,
    resolvedFindings,
    totalFindings,
    dismissalRate,
    findingsByDecision: visibleFindingsByDecision,
  };

  return {
    metrics: scopedMetrics,
    decisions,
    spaces: visibleSpaces,
    // Do not reveal configured space keys the caller cannot see.
    watchedSpaces: settings.watchedSpaces.filter((s) => visibleSpaceKeys.has(s)),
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

  const settings = await getSettings();
  const allowedSpaces =
    settings.watchedSpaces.length > 0 ? spaceKeys.filter((k) => settings.watchedSpaces.includes(k)) : spaceKeys;
  if (allowedSpaces.length === 0) {
    throw new Error(
      `None of the selected spaces (${spaceKeys.join(', ')}) are in the configured watched spaces list. Ask an admin to update Drift Settings.`,
    );
  }

  let queuedPages = 0;
  for (const key of allowedSpaces) {
    // Use asUser() so users can only index Confluence spaces they have access to.
    const pageIds = await listSpacePageIds(key, 500, true);
    if (pageIds.length > 0) {
      queuedPages += await enqueuePages(pageIds);
    }
  }

  log.info('dashboard.index_spaces.queued', { spaces: allowedSpaces, queuedPages });
  return { queuedPages, spaces: allowedSpaces };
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
