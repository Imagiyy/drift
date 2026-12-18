import { filterAccessiblePageIdsAsUser, listSpacesWithStatus } from '../../atlassian/confluence';
import { isJiraAdminAsUser } from '../../atlassian/jira';
import * as repo from '../../db/repo';
import { getSettings } from '../../services/settings';
import { isRepoDecision } from '../../services/visibility';
import type { ActionPayload } from '../../types/events';
import { safely } from './shared';

export const driftStatus = (payload?: ActionPayload) =>
  safely('status', async () => {
    const [metrics, rawDecisions, rawPages, spaceResult, settings, isAdmin] = await Promise.all([
      repo.dashboardMetrics(),
      repo.listDecisions(2000, true),
      repo.listPages(2000),
      listSpacesWithStatus(true),
      getSettings(),
      isJiraAdminAsUser().catch(() => false),
    ]);

    const visibleSpaceKeys = spaceResult.available ? new Set(spaceResult.spaces.map((s) => s.key)) : new Set<string>();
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
    const visibleDecisions = spaceVisibleDecisions.filter((d) => isRepoDecision(d) || accessiblePageIds.has(d.page_id));

    let activeDecisions = 0;
    let staleDecisions = 0;
    let supersededDecisions = 0;
    let openFindings = 0;
    let openConflicts = 0;
    let dismissedFindings = 0;
    let resolvedFindings = 0;

    for (const d of visibleDecisions) {
      if (d.status === 'possibly_stale') staleDecisions++;
      else if (d.status === 'superseded') supersededDecisions++;
      else activeDecisions++;

      const counts = metrics.findingsByDecision[d.id];
      if (counts) {
        openFindings += counts.open;
        openConflicts += counts.openConflicts ?? 0;
        dismissedFindings += counts.dismissed;
        resolvedFindings += counts.resolved;
      }
    }

    const totalFindings = openFindings + dismissedFindings + resolvedFindings;
    const dismissalRate = totalFindings > 0 ? Number((dismissedFindings / totalFindings).toFixed(3)) : 0;
    const visibleWatchedSpaces = isAdmin
      ? settings.watchedSpaces
      : settings.watchedSpaces.filter((s) => visibleSpaceKeys.has(s));

    const summary = {
      pages: visiblePages.length,
      decisions: activeDecisions + staleDecisions,
      openFindings,
    };

    if (payload?.detail === false) return summary;

    return {
      ...summary,
      health: {
        activeDecisions,
        staleDecisions,
        supersededDecisions,
        openConflicts,
        dismissedFindings,
        resolvedFindings,
        dismissalRate,
        commentMode: settings.commentMode,
        watchedSpaces: visibleWatchedSpaces,
        extractModel: settings.extractModel,
        checkModel: settings.checkModel,
      },
    };
  });
