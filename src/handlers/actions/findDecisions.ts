import * as repo from '../../db/repo';
import { rank } from '../../lib/rank';
import { decisionSearchText, decisionView } from '../../services/checker';
import { filterByVisibleSpacesForUser, pickVisibleDecisionsForUser } from '../../services/visibility';
import type { ActionPayload } from '../../types/events';
import { safely, str } from './shared';

export const findDecisions = (payload: ActionPayload) =>
  safely('findDecisions', async () => {
    const query = str(payload.query, 2000);
    const allRaw = await repo.listDecisions();
    const spaceVisible = await filterByVisibleSpacesForUser(allRaw);

    if (spaceVisible.length === 0) {
      return { decisions: [], note: 'No decisions indexed yet. Ask an admin to run "index space <KEY>".' };
    }
    const ordered = query
      ? rank(
          query,
          spaceVisible.map((d) => ({ ...d, text: decisionSearchText(d) })),
          spaceVisible.length,
        )
      : spaceVisible;
    const hits = await pickVisibleDecisionsForUser(ordered, 10);
    return {
      query,
      decisions: hits.map(decisionView),
      note: hits.length === 0 ? 'No recorded decision matches. The team may not have documented this yet.' : undefined,
    };
  });
