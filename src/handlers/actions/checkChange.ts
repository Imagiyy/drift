import { checkChange, findingView } from '../../services/checker';
import type { ActionPayload } from '../../types/events';
import { safely, str } from './shared';

export const checkChangeAction = (payload: ActionPayload) =>
  safely('checkChange', async () => {
    const change = str(payload.change);
    if (change.length < 20) return { error: 'Provide the change to check (a diff, plan, or description).' };
    const kind = str(payload.kind) === 'plan' ? 'plan' : 'diff';
    const { findings, considered, totalDecisions } = await checkChange(kind, change, { filterForUser: true });
    const coverageNote =
      totalDecisions > 0 && considered < totalDecisions
        ? considered === 0
          ? `Keyword ranking found 0 matching decisions out of ${totalDecisions} active rules; synonym-only conflicts may not be checked. Use find-decisions to browse rules manually.`
          : `Checked top ${considered} keyword-matched decisions out of ${totalDecisions} accessible rules.`
        : undefined;
    return {
      verdict: findings.some((f) => f.verdict === 'conflict') ? 'conflicts' : findings.length ? 'risks' : 'clear',
      checkedAgainst: `${considered} of ${totalDecisions} recorded decisions`,
      ...(coverageNote ? { coverageNote } : {}),
      findings: findings.map((f) => findingView(f)),
    };
  });
