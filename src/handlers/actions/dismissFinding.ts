import { getIssue } from '../../atlassian/jira';
import * as repo from '../../db/repo';
import type { ActionContext, ActionPayload } from '../../types/events';
import { safely, str } from './shared';

export const dismissFinding = (payload: ActionPayload, context?: ActionContext) =>
  safely('dismissFinding', async () => {
    const id = str(payload.findingId, 64);
    if (!id) return { error: 'Provide a findingId.' };

    const existing = await repo.getFindingById(id);
    if (!existing) return { error: `No finding with id ${id}.` };

    if (existing.target_type === 'jira') {
      const visible = await getIssue(existing.target_id, true);
      if (!visible) return { error: `No finding with id ${id}.` };
    }

    const status = str(payload.resolution) === 'resolved' ? 'resolved' : 'dismissed';
    const who = context?.principal?.accountId ?? context?.accountId ?? 'unknown';
    const ok = await repo.setFindingStatus(id, status, who);
    if (!ok) return { error: `No finding with id ${id}.` };

    await repo.insertAudit({
      actorAccountId: who,
      action: `finding.${status}`,
      targetType: 'finding',
      targetId: id,
    });
    return {
      findingId: id,
      status,
      note: 'Thanks. Drift will not raise this again here, and down-weights this decision for similar changes.',
    };
  });
