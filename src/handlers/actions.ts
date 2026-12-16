/**
 * Rovo actions. The same functions back the Rovo agent and the MCP tools
 * (rovo:mcp), so Claude Code / Cursor get exactly what Rovo gets.
 *
 * Every action returns JSON and never throws to the caller: errors become a
 * readable `{ error }` the agent can relay.
 */
import { listSpacePageIds } from '../atlassian/confluence';
import * as repo from '../db/repo';
import { errMessage, log } from '../lib/log';
import { rank } from '../lib/rank';
import { checkChange, decisionSearchText, decisionView, findingView } from '../services/checker';
import { checkIssue } from '../services/issues';
import { enqueuePages } from './events';

type Payload = Record<string, unknown>;
interface ActionContext {
  principal?: { accountId?: string };
  accountId?: string;
}

const str = (v: unknown, max = 100_000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

async function safely<T>(name: string, fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    log.error(`action.${name}.failed`, { error: errMessage(e) });
    return { error: errMessage(e) };
  }
}

export const findDecisions = (payload: Payload) =>
  safely('findDecisions', async () => {
    const query = str(payload.query, 2000);
    const all = await repo.listDecisions();
    if (all.length === 0) {
      return { decisions: [], note: 'No decisions indexed yet. Ask an admin to run "index space <KEY>".' };
    }
    const hits = query
      ? rank(query, all.map((d) => ({ ...d, text: decisionSearchText(d) })), 10)
      : all.slice(0, 10);
    return {
      query,
      decisions: hits.map(decisionView),
      note: hits.length === 0 ? 'No recorded decision matches. The team may not have documented this yet.' : undefined,
    };
  });

export const checkChangeAction = (payload: Payload) =>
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

export const checkIssueAction = (payload: Payload) =>
  safely('checkIssue', async () => {
    const issueKey = str(payload.issueKey, 64).toUpperCase();
    if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(issueKey)) return { error: `"${issueKey}" is not a valid issue key.` };
    const [outcome, existing] = await Promise.all([
      checkIssue(issueKey, { post: false }),
      repo.listFindings('jira', issueKey),
    ]);
    return {
      issueKey,
      status: outcome.status,
      reason: outcome.status === 'skipped' ? outcome.reason : undefined,
      findings: outcome.status === 'flagged' ? outcome.findings.map((f) => findingView(f)) : [],
      previouslyReported: existing.map((f) => ({
        findingId: f.id,
        status: f.status,
        verdict: f.verdict,
        decision: f.decision_statement,
      })),
    };
  });

export const indexSpace = (payload: Payload) =>
  safely('indexSpace', async () => {
    const spaceKey = str(payload.spaceKey, 255);
    if (!spaceKey) return { error: 'Provide a Confluence space key.' };
    const ids = await listSpacePageIds(spaceKey);
    await enqueuePages(ids);
    return {
      spaceKey,
      queuedPages: ids.length,
      note: 'Indexing runs in the background; unchanged pages are skipped. Ask for status in a minute or two.',
    };
  });

export const dismissFinding = (payload: Payload, context?: ActionContext) =>
  safely('dismissFinding', async () => {
    const id = str(payload.findingId, 64);
    const status = str(payload.resolution) === 'resolved' ? 'resolved' : 'dismissed';
    const who = context?.principal?.accountId ?? context?.accountId ?? 'unknown';
    const ok = await repo.setFindingStatus(id, status, who);
    return ok
      ? { findingId: id, status, note: 'Thanks. Drift will not raise this again here, and down-weights this decision for similar changes.' }
      : { error: `No finding with id ${id}.` };
  });

export const driftStatus = () => safely('status', () => repo.stats());
