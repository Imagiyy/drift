import { buildWhyChain } from '../../services/whyChain';
import type { ActionPayload } from '../../types/events';
import { safely, str } from './shared';

export const explainWhy = (payload: ActionPayload) =>
  safely('explainWhy', async () => {
    const target = str(payload.target, 1000);
    if (!target) {
      return { error: 'Provide a Jira issue key, pull request ref, file path, decision id, or topic.' };
    }
    return buildWhyChain(target, { asUser: true });
  });
