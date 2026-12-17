import { listVisibleSpaceKeysAsUser } from '../../atlassian/confluence';
import { getIssue } from '../../atlassian/jira';
import * as repo from '../../db/repo';
import { extractJiraKeys } from '../../lib/keys';
import { rank } from '../../lib/rank';
import { decisionSearchText, decisionView } from '../../services/checker';
import type { ActionPayload } from '../../types/events';
import type { FindingContext } from '../../types/finding';
import { safely, str } from './shared';

function parseContext(raw: string | null | undefined): FindingContext | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as FindingContext;
  } catch {
    return undefined;
  }
}

export const getContext = (payload: ActionPayload) =>
  safely('getContext', async () => {
    const target = str(payload.target, 1000);
    if (!target) return { error: 'Provide a file path, module name, Jira issue key, or topic.' };

    const jiraKeys = extractJiraKeys([target]);
    const accessibleKeys = new Set<string>();
    for (const key of jiraKeys) {
      // Enforce caller Jira permissions via asUser() before exposing issue-linked findings.
      const issue = await getIssue(key, true);
      if (issue) accessibleKeys.add(issue.key);
    }

    const queryTokens = target.replace(/[/\\._-]+/g, ' ').trim();
    const [allRaw, visibleSpaces] = await Promise.all([repo.listDecisions(), listVisibleSpaceKeysAsUser()]);
    const allDecisions = visibleSpaces
      ? allRaw.filter(
          (d) =>
            !d.space_key || d.page_id.startsWith('repo:') || d.source_kind === 'repo' || visibleSpaces.has(d.space_key),
        )
      : allRaw;

    if (allDecisions.length === 0) {
      return {
        target,
        decisions: [],
        openFindings: [],
        note: 'No decisions indexed yet. Ask an admin to run "index space <KEY>".',
      };
    }

    const matched = rank(
      queryTokens,
      allDecisions.map((d) => ({ ...d, text: decisionSearchText(d) })),
      8,
    );

    const decisionIds = matched.map((d) => d.id);
    const rawFindings = await repo.listFindingsForDecisions(decisionIds);

    const openFindings = rawFindings
      .filter((f) => {
        if (f.target_type === 'jira' && !accessibleKeys.has(f.target_id)) {
          // Only include Jira findings when the caller explicitly targeted an issue they can view.
          return false;
        }
        return true;
      })
      .slice(0, 15)
      .map((f) => {
        const ctx = parseContext(f.context);
        return {
          findingId: f.id,
          targetType: f.target_type,
          targetId: f.target_id,
          verdict: f.verdict,
          confidence: f.confidence,
          decisionId: f.decision_id,
          explanation: f.explanation,
          suggestion: f.suggestion || undefined,
          prUrl: ctx?.prUrl,
          files: ctx?.files,
          jiraKeys: ctx?.jiraKeys,
        };
      });

    return {
      target,
      decisions: matched.map(decisionView),
      openFindings,
      note:
        matched.length === 0
          ? 'No recorded decisions matched this path or topic.'
          : `${matched.length} relevant decision(s), ${openFindings.length} related open finding(s).`,
    };
  });
