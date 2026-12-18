import * as repo from '../../db/repo';
import { findingView } from '../../services/checker';
import { checkIssue } from '../../services/issues';
import { filterVisibleDecisionsForUser } from '../../services/visibility';
import type { ActionPayload } from '../../types/events';
import { safely, str } from './shared';

export const checkIssueAction = (payload: ActionPayload) =>
  safely('checkIssue', async () => {
    const issueKey = str(payload.issueKey, 64).toUpperCase();
    if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(issueKey)) return { error: `"${issueKey}" is not a valid issue key.` };
    const [outcome, existing] = await Promise.all([
      checkIssue(issueKey, { post: false, asUser: true }),
      repo.listFindings('jira', issueKey),
    ]);
    if (outcome.status === 'skipped' && outcome.reason === 'issue not found') {
      return { issueKey, status: outcome.status, reason: outcome.reason, findings: [], previouslyReported: [] };
    }
    let visibleExisting = existing;
    if (existing.length > 0) {
      const citedIds = new Set(existing.map((f) => f.decision_id));
      const allDecisions = await repo.listDecisions(2000, true);
      const citedDecisions = allDecisions.filter((d) => citedIds.has(d.id));
      const visibleDecisions =
        citedDecisions.length > 0 ? await filterVisibleDecisionsForUser(citedDecisions, { allowRepo: true }) : [];
      const visibleDecisionIds = new Set(visibleDecisions.map((d) => d.id));
      visibleExisting = existing.filter((f) => visibleDecisionIds.has(f.decision_id));
    }
    const coverageNote =
      outcome.status !== 'skipped' && outcome.totalDecisions > 0 && outcome.considered < outcome.totalDecisions
        ? outcome.considered === 0
          ? `Keyword ranking matched 0 of ${outcome.totalDecisions} accessible decisions; synonym-only conflicts may not be checked.`
          : `Checked top ${outcome.considered} keyword-matched decisions out of ${outcome.totalDecisions} accessible rules.`
        : undefined;
    return {
      issueKey,
      status: outcome.status,
      reason: outcome.status === 'skipped' ? outcome.reason : undefined,
      ...(outcome.status !== 'skipped'
        ? { checkedAgainst: `${outcome.considered} of ${outcome.totalDecisions} recorded decisions` }
        : {}),
      ...(coverageNote ? { coverageNote } : {}),
      findings: outcome.status === 'flagged' ? outcome.findings.map((f) => findingView(f)) : [],
      previouslyReported: visibleExisting.map((f) => ({
        findingId: f.id,
        status: f.status,
        verdict: f.verdict,
        decision: f.decision_statement,
      })),
    };
  });
