import { canViewPullRequestAsUser } from '../../atlassian/bitbucket';
import { getIssue } from '../../atlassian/jira';
import * as repo from '../../db/repo';
import { extractJiraKeys } from '../../lib/keys';
import { rank } from '../../lib/rank';
import { decisionSearchText, decisionView } from '../../services/checker';
import { filterByVisibleSpacesForUser, pickVisibleDecisionsForUser } from '../../services/visibility';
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
    const jiraVisibility = new Map<string, boolean>();
    for (const key of jiraKeys) {
      // Enforce caller Jira permissions via asUser() before exposing issue-linked findings.
      const issue = await getIssue(key, true);
      jiraVisibility.set(key, Boolean(issue));
      if (issue) {
        accessibleKeys.add(issue.key);
        jiraVisibility.set(issue.key, true);
      }
    }

    const queryTokens = target.replace(/[/\\._-]+/g, ' ').trim();
    const allRaw = await repo.listDecisions();
    const spaceVisible = await filterByVisibleSpacesForUser(allRaw);

    if (spaceVisible.length === 0) {
      return {
        target,
        decisions: [],
        openFindings: [],
        note:
          allRaw.length === 0
            ? 'No decisions indexed yet. Ask an admin to run "index space <KEY>".'
            : 'No decisions accessible to the current user in visible Confluence spaces.',
      };
    }

    const ordered = rank(
      queryTokens,
      spaceVisible.map((d) => ({ ...d, text: decisionSearchText(d) })),
      spaceVisible.length,
    );
    const matched = await pickVisibleDecisionsForUser(ordered, 8);

    const decisionIds = matched.map((d) => d.id);
    const rawFindings = await repo.listFindingsForDecisions(decisionIds);

    const prVisibility = new Map<string, boolean>();
    const canViewPr = async (targetId: string): Promise<boolean> => {
      const cached = prVisibility.get(targetId);
      if (cached !== undefined) return cached;
      const m = /^([^/\s]+)\/([^#\s]+)#(\d+)$/.exec(targetId);
      if (!m) {
        prVisibility.set(targetId, false);
        return false;
      }
      const prId = Number(m[3]);
      const ok = Number.isInteger(prId) && prId > 0 ? await canViewPullRequestAsUser(m[1]!, m[2]!, prId) : false;
      prVisibility.set(targetId, ok);
      return ok;
    };

    const canViewJiraKey = async (key: string): Promise<boolean> => {
      const upper = key.trim().toUpperCase();
      if (!upper) return false;
      const cached = jiraVisibility.get(upper);
      if (cached !== undefined) return cached;
      const issue = await getIssue(upper, true);
      const ok = Boolean(issue);
      jiraVisibility.set(upper, ok);
      return ok;
    };

    const openFindings: Array<{
      findingId: string;
      targetType: string;
      targetId: string;
      verdict: string;
      confidence: number;
      decisionId: string;
      explanation: string;
      suggestion?: string;
      prUrl?: string;
      files?: string[];
      jiraKeys?: string[];
    }> = [];

    for (const f of rawFindings) {
      if (openFindings.length >= 15) break;
      if (f.target_type === 'jira') {
        if (!accessibleKeys.has(f.target_id)) continue;
      } else if (f.target_type === 'bitbucket-pr') {
        if (!(await canViewPr(f.target_id))) continue;
      } else {
        continue;
      }

      const ctx = parseContext(f.context);
      let visibleJiraKeys: string[] | undefined;
      if (ctx?.jiraKeys?.length) {
        const filtered: string[] = [];
        for (const k of ctx.jiraKeys) {
          if (await canViewJiraKey(k)) filtered.push(k);
        }
        visibleJiraKeys = filtered.length > 0 ? filtered : undefined;
      }

      openFindings.push({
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
        jiraKeys: visibleJiraKeys,
      });
    }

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
