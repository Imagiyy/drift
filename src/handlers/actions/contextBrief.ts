import { generateIssueBrief } from '../../services/brief';
import type { ActionPayload } from '../../types/events';
import { safely, str } from './shared';

export const contextBriefAction = (payload: ActionPayload) =>
  safely('contextBrief', async () => {
    const issueKey = str(payload.issueKey, 64).toUpperCase();
    if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(issueKey)) return { error: `"${issueKey}" is not a valid issue key.` };
    // Use asUser() read check so users never get a brief for an issue they cannot view.
    return await generateIssueBrief(issueKey, { post: false, asUser: true });
  });
