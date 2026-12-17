import { listVisibleSpaceKeysAsUser } from '../../atlassian/confluence';
import * as repo from '../../db/repo';
import { rank } from '../../lib/rank';
import { decisionSearchText, decisionView } from '../../services/checker';
import type { ActionPayload } from '../../types/events';
import { safely, str } from './shared';

export const findDecisions = (payload: ActionPayload) =>
  safely('findDecisions', async () => {
    const query = str(payload.query, 2000);
    const [allRaw, visibleSpaces] = await Promise.all([repo.listDecisions(), listVisibleSpaceKeysAsUser()]);
    const all = visibleSpaces
      ? allRaw.filter(
          (d) =>
            !d.space_key || d.page_id.startsWith('repo:') || d.source_kind === 'repo' || visibleSpaces.has(d.space_key),
        )
      : allRaw;

    if (all.length === 0) {
      return { decisions: [], note: 'No decisions indexed yet. Ask an admin to run "index space <KEY>".' };
    }
    const hits = query
      ? rank(
          query,
          all.map((d) => ({ ...d, text: decisionSearchText(d) })),
          10,
        )
      : all.slice(0, 10);
    return {
      query,
      decisions: hits.map(decisionView),
      note: hits.length === 0 ? 'No recorded decision matches. The team may not have documented this yet.' : undefined,
    };
  });
