import * as repo from '../../db/repo';
import { getSettings } from '../../services/settings';
import { safely } from './shared';

export const driftStatus = () =>
  safely('status', async () => {
    const [metrics, settings] = await Promise.all([repo.dashboardMetrics(), getSettings()]);
    return {
      pages: metrics.pages,
      decisions: metrics.activeDecisions + metrics.staleDecisions,
      openFindings: metrics.openFindings,
      health: {
        activeDecisions: metrics.activeDecisions,
        staleDecisions: metrics.staleDecisions,
        supersededDecisions: metrics.supersededDecisions,
        openConflicts: metrics.openConflicts,
        dismissedFindings: metrics.dismissedFindings,
        resolvedFindings: metrics.resolvedFindings,
        dismissalRate: metrics.dismissalRate,
        commentMode: settings.commentMode,
        watchedSpaces: settings.watchedSpaces,
        extractModel: settings.extractModel,
        checkModel: settings.checkModel,
      },
    };
  });
