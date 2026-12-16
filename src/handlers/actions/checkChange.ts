import { checkChange, findingView } from '../../services/checker';
import type { ActionPayload } from '../../types/events';
import { safely, str } from './shared';

export const checkChangeAction = (payload: ActionPayload) =>
  safely('checkChange', async () => {
    const change = str(payload.change);
    if (change.length < 20) return { error: 'Provide the change to check (a diff, plan, or description).' };
    const kind = str(payload.kind) === 'plan' ? 'plan' : 'diff';
    const { findings, considered, totalDecisions } = await checkChange(kind, change);
    return {
      verdict: findings.some((f) => f.verdict === 'conflict') ? 'conflicts' : findings.length ? 'risks' : 'clear',
      checkedAgainst: `${considered} of ${totalDecisions} recorded decisions`,
      findings: findings.map((f) => findingView(f)),
    };
  });
