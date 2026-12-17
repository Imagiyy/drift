import * as repo from '../../db/repo';
import { errMessage, log } from '../../lib/log';
import { resolvePageOwnership } from '../../services/ownership';
import { ensureStaleDecisionTask, syncPageByline } from '../../services/staleness';

/**
 * Daily scheduled maintenance:
 * 1. Prune expired link cache rows.
 * 2. Refresh page ownership cache (REST fallback in headless schedule).
 * 3. Ensure any `possibly_stale` decisions without an owner Jira task get one.
 */
export async function dailyMaintenance(): Promise<{
  prunedLinks: number;
  refreshedPages: number;
  staleTasksCreated: number;
}> {
  const prunedLinks = await repo.pruneExpiredLinks();
  const pages = await repo.listPages(200);
  let refreshedPages = 0;
  for (const p of pages) {
    try {
      await resolvePageOwnership(p.page_id, { useTwg: false });
      await syncPageByline(p.page_id);
      refreshedPages++;
    } catch (e) {
      log.warn('maintenance.page.failed', { pageId: p.page_id, error: errMessage(e) });
    }
  }

  const staleDecisions = await repo.listStaleDecisions(100);
  let staleTasksCreated = 0;
  for (const d of staleDecisions) {
    try {
      const res = await ensureStaleDecisionTask(d, { triggerRef: `page:${d.page_id}` });
      if (res.status === 'created') staleTasksCreated++;
    } catch (e) {
      log.warn('maintenance.stale_task.failed', { decisionId: d.id, error: errMessage(e) });
    }
  }

  log.info('maintenance.daily.completed', { prunedLinks, refreshedPages, staleTasksCreated });
  return { prunedLinks, refreshedPages, staleTasksCreated };
}
