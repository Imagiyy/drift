import { listVisibleSpaceKeysAsUser } from '../../atlassian/confluence';
import { checkChange, findingView } from '../../services/checker';
import type { ActionPayload } from '../../types/events';
import { safely, str } from './shared';

export const checkChangeAction = (payload: ActionPayload) =>
  safely('checkChange', async () => {
    const change = str(payload.change);
    if (change.length < 20) return { error: 'Provide the change to check (a diff, plan, or description).' };
    const kind = str(payload.kind) === 'plan' ? 'plan' : 'diff';
    const [{ findings: rawFindings, considered, totalDecisions }, visibleSpaces] = await Promise.all([
      checkChange(kind, change),
      listVisibleSpaceKeysAsUser(),
    ]);
    const findings = visibleSpaces
      ? rawFindings.filter(
          (f) =>
            !f.decision.space_key ||
            f.decision.page_id.startsWith('repo:') ||
            f.decision.source_kind === 'repo' ||
            visibleSpaces.has(f.decision.space_key),
        )
      : rawFindings;
    return {
      verdict: findings.some((f) => f.verdict === 'conflict') ? 'conflicts' : findings.length ? 'risks' : 'clear',
      checkedAgainst: `${considered} of ${totalDecisions} recorded decisions`,
      findings: findings.map((f) => findingView(f)),
    };
  });
