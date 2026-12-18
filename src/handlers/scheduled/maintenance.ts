import { findExistingCurrentPageIdsAsApp } from '../../atlassian/confluence';
import * as repo from '../../db/repo';
import { errMessage, log } from '../../lib/log';
import { mysqlNow } from '../../lib/time';
import { resolvePageOwnership } from '../../services/ownership';
import { ensureStaleDecisionTask, syncPageByline } from '../../services/staleness';
import { isRepoDecision } from '../../services/visibility';

type ResolveOwnershipCache = NonNullable<Parameters<typeof resolvePageOwnership>[1]>['userCache'];

/**
 * Daily scheduled maintenance:
 * 1. Prune expired link cache rows and aged bridge webhook replay markers.
 * 2. Purge indexed Confluence pages that have been deleted or trashed.
 * 3. Refresh page ownership cache (REST fallback in headless schedule) and sync bylines.
 * 4. Ensure any `possibly_stale` decisions without an owner Jira task get one.
 */
export async function dailyMaintenance(): Promise<{
  prunedLinks: number;
  prunedAudits: number;
  purgedPages: number;
  refreshedPages: number;
  staleTasksCreated: number;
}> {
  const prunedLinks = await repo.pruneExpiredLinks();
  const auditCutoff = mysqlNow(new Date(Date.now() - 24 * 60 * 60 * 1000));
  const prunedAudits = await repo.pruneOldAudits('bridge.webhook_seen', auditCutoff);

  const pages = await repo.listPages(500);
  const confluencePages = pages.filter((p) => !isRepoDecision(p));
  const existingConfluenceIds =
    confluencePages.length > 0
      ? await findExistingCurrentPageIdsAsApp(confluencePages.map((p) => p.page_id))
      : undefined;

  let purgedPages = 0;
  let refreshedPages = 0;
  const purgedPageIds = new Set<string>();
  const userCache: ResolveOwnershipCache = new Map();

  for (const p of pages) {
    if (isRepoDecision(p)) continue;

    if (existingConfluenceIds && !existingConfluenceIds.has(p.page_id)) {
      try {
        await repo.deletePage(p.page_id);
        purgedPageIds.add(p.page_id);
        purgedPages++;
      } catch (e) {
        log.warn('maintenance.page_purge.failed', { pageId: p.page_id, error: errMessage(e) });
      }
      continue;
    }

    try {
      await resolvePageOwnership(p.page_id, { useTwg: false, userCache });
      await syncPageByline(p.page_id);
      refreshedPages++;
    } catch (e) {
      log.warn('maintenance.page.failed', { pageId: p.page_id, error: errMessage(e) });
    }
  }

  const staleDecisions = await repo.listStaleDecisions(100);
  let staleTasksCreated = 0;
  for (const d of staleDecisions) {
    if (purgedPageIds.has(d.page_id)) continue;
    try {
      const res = await ensureStaleDecisionTask(d, { triggerRef: `page:${d.page_id}` });
      if (res.status === 'created') staleTasksCreated++;
    } catch (e) {
      log.warn('maintenance.stale_task.failed', { decisionId: d.id, error: errMessage(e) });
    }
  }

  log.info('maintenance.daily.completed', {
    prunedLinks,
    prunedAudits,
    purgedPages,
    refreshedPages,
    staleTasksCreated,
  });
  return { prunedLinks, prunedAudits, purgedPages, refreshedPages, staleTasksCreated };
}
