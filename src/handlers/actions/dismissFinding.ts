import { canViewPullRequestAsUser } from '../../atlassian/bitbucket';
import { getIssue } from '../../atlassian/jira';
import * as repo from '../../db/repo';
import type { ActionContext, ActionPayload } from '../../types/events';
import { safely, str } from './shared';

async function canAccessFindingTarget(targetType: string, targetId: string): Promise<boolean> {
  if (targetType === 'jira') {
    const visible = await getIssue(targetId, true);
    return Boolean(visible);
  }
  if (targetType === 'bitbucket-pr') {
    const m = /^([^/\s]+)\/([^#\s]+)#(\d+)$/.exec(targetId);
    if (!m) return false;
    const prId = Number(m[3]);
    if (!Number.isInteger(prId) || prId <= 0) return false;
    return canViewPullRequestAsUser(m[1]!, m[2]!, prId);
  }
  // Fail closed on any unrecognised or internal target type.
  return false;
}

export const dismissFinding = (payload: ActionPayload, context?: ActionContext) =>
  safely('dismissFinding', async () => {
    const id = str(payload.findingId, 64);
    if (!id) return { error: 'Provide a findingId.' };

    const existing = await repo.getFindingById(id);
    if (!existing) return { error: `No finding with id ${id}.` };

    const allowed = await canAccessFindingTarget(existing.target_type, existing.target_id);
    if (!allowed) return { error: `No finding with id ${id}.` };

    const rawResolution = str(payload.resolution, 32).toLowerCase();
    if (rawResolution && rawResolution !== 'dismissed' && rawResolution !== 'resolved') {
      return { error: 'Resolution must be "dismissed" or "resolved".' };
    }
    const status = rawResolution === 'resolved' ? 'resolved' : 'dismissed';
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
