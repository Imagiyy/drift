import { canViewPullRequestAsUser } from '../atlassian/bitbucket';
import { getIssue, getIssueRemoteLinks } from '../atlassian/jira';
import * as repo from '../db/repo';
import { extractJiraKeys } from '../lib/keys';
import { rank } from '../lib/rank';
import type { DecisionWithSource } from '../types/decision';
import type { FindingContext } from '../types/finding';
import type { EntityRef, Link, WhyChain } from '../types/graph';
import { decisionSearchText } from './checker';
import { resolvePageOwnership } from './ownership';
import { filterByVisibleSpacesForUser, pickVisibleDecisionsForUser } from './visibility';

function parseContext(raw: string | null | undefined): FindingContext | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as FindingContext;
  } catch {
    return undefined;
  }
}

function addNode(nodes: Map<string, EntityRef>, ref: EntityRef): void {
  const key = `${ref.kind}:${ref.id}`;
  const prev = nodes.get(key);
  nodes.set(key, {
    ...prev,
    ...ref,
    title: ref.title ?? prev?.title,
    url: ref.url ?? prev?.url,
  });
}

function addLink(links: Link[], seen: Set<string>, link: Link): void {
  const key = `${link.from.kind}:${link.from.id}|${link.relation}|${link.to.kind}:${link.to.id}`;
  if (seen.has(key)) return;
  seen.add(key);
  links.push(link);
}

/**
 * Assemble the traceability "why chain" for an issue, PR, file path, decision id,
 * or topic: `PR -> Jira issue -> Confluence design page -> decision -> owner & team`.
 */
export async function buildWhyChain(rawTarget: string, opts: { asUser?: boolean } = {}): Promise<WhyChain> {
  const target = rawTarget.trim();
  const useUser = opts.asUser ?? false;
  const nodes = new Map<string, EntityRef>();
  const links: Link[] = [];
  const seenLinks = new Set<string>();

  const allRaw = await repo.listDecisions(2000, true);
  const allDecisions = useUser ? await filterByVisibleSpacesForUser(allRaw) : allRaw;
  const byDecisionId = new Map(allDecisions.map((d) => [d.id, d]));

  const jiraKeys = extractJiraKeys([target]);
  const primaryJiraKey = jiraKeys[0];
  let matchedDecisions: DecisionWithSource[] = [];
  let decisionLimit: number;

  const prViewCache = new Map<string, boolean>();
  const canViewPrRef = async (prTarget: string): Promise<boolean> => {
    if (!useUser) return true;
    const cached = prViewCache.get(prTarget);
    if (cached !== undefined) return cached;
    const m = /^([^/\s]+)\/([^#\s]+)#(\d+)$/.exec(prTarget);
    const prId = m ? Number(m[3]) : NaN;
    const ok = m && Number.isInteger(prId) && prId > 0 ? await canViewPullRequestAsUser(m[1]!, m[2]!, prId) : false;
    prViewCache.set(prTarget, ok);
    return ok;
  };

  if (primaryJiraKey) {
    const issue = await getIssue(primaryJiraKey, useUser);
    if (!issue) {
      return {
        target,
        nodes: [],
        links: [],
        decisions: [],
        summary: `Jira issue ${primaryJiraKey} was not found or is not visible to you.`,
      };
    }

    const issueRef: EntityRef = { kind: 'issue', id: issue.key, title: issue.summary };
    addNode(nodes, issueRef);

    const [findings, storedLinks, remoteLinks] = await Promise.all([
      repo.listFindings('jira', issue.key),
      repo.listLinksForEntity('issue', issue.key),
      getIssueRemoteLinks(issue.key, useUser),
    ]);

    for (const l of storedLinks) {
      addNode(nodes, l.from);
      addNode(nodes, l.to);
      addLink(links, seenLinks, l);
    }

    for (const rl of remoteLinks) {
      const pageRef: EntityRef = { kind: 'page', id: rl.url, title: rl.title || rl.url, url: rl.url };
      addNode(nodes, pageRef);
      addLink(links, seenLinks, { from: issueRef, to: pageRef, relation: 'links_to', source: 'rest' });
    }

    const fromFindings: DecisionWithSource[] = [];
    for (const f of findings) {
      const dec = byDecisionId.get(f.decision_id);
      if (dec) fromFindings.push(dec);
      const ctx = parseContext(f.context);
      if (ctx?.repo && ctx.prId) {
        const prTarget = `${ctx.repo}#${ctx.prId}`;
        if (!(await canViewPrRef(prTarget))) continue;
        const prRef: EntityRef = {
          kind: 'pr',
          id: prTarget,
          title: ctx.prTitle ?? `PR #${ctx.prId}`,
          url: ctx.prUrl,
        };
        addNode(nodes, prRef);
        addLink(links, seenLinks, { from: prRef, to: issueRef, relation: 'references', source: 'derived' });
      }
    }

    if (fromFindings.length > 0) {
      matchedDecisions = fromFindings;
      decisionLimit = fromFindings.length;
    } else {
      const active = allDecisions.filter((d) => d.status !== 'superseded');
      decisionLimit = 5;
      matchedDecisions = rank(
        `${issue.summary} ${issue.description}`,
        active.map((d) => ({ ...d, text: decisionSearchText(d) })),
        useUser ? active.length : decisionLimit,
      );
    }
  } else if (/^[^/\s]+\/[^#\s]+#\d+$/.test(target)) {
    if (!(await canViewPrRef(target))) {
      return {
        target,
        nodes: [],
        links: [],
        decisions: [],
        summary: `Pull request ${target} was not found or is not visible to you.`,
      };
    }
    const prRef: EntityRef = { kind: 'pr', id: target };
    addNode(nodes, prRef);
    const [findings, storedLinks] = await Promise.all([
      repo.listFindings('bitbucket-pr', target),
      repo.listLinksForEntity('pr', target),
    ]);
    for (const l of storedLinks) {
      addNode(nodes, l.from);
      addNode(nodes, l.to);
      addLink(links, seenLinks, l);
    }
    for (const f of findings) {
      const dec = byDecisionId.get(f.decision_id);
      if (dec) matchedDecisions.push(dec);
      const ctx = parseContext(f.context);
      if (ctx?.prUrl) prRef.url = ctx.prUrl;
      if (ctx?.prTitle) prRef.title = ctx.prTitle;
      for (const k of ctx?.jiraKeys ?? []) {
        if (useUser && !(await getIssue(k, true))) continue;
        const issueRef: EntityRef = { kind: 'issue', id: k };
        addNode(nodes, issueRef);
        addLink(links, seenLinks, { from: prRef, to: issueRef, relation: 'references', source: 'derived' });
      }
    }
    addNode(nodes, prRef);
    decisionLimit = matchedDecisions.length;
  } else if (byDecisionId.has(target)) {
    matchedDecisions = [byDecisionId.get(target)!];
    decisionLimit = 1;
  } else {
    const active = allDecisions.filter((d) => d.status !== 'superseded');
    decisionLimit = 6;
    matchedDecisions = rank(
      target.replace(/[/\\._-]+/g, ' '),
      active.map((d) => ({ ...d, text: decisionSearchText(d) })),
      useUser ? active.length : decisionLimit,
    );
  }

  // Deduplicate decisions while preserving order.
  const seenDec = new Set<string>();
  const dedupedDecisions = matchedDecisions.filter((d) => {
    if (seenDec.has(d.id)) return false;
    seenDec.add(d.id);
    return true;
  });
  const uniqueDecisions = useUser
    ? await pickVisibleDecisionsForUser(dedupedDecisions, decisionLimit)
    : dedupedDecisions;

  // Resolve pages, owners, teams, and linked PRs/issues for each decision.
  const decisionViews: WhyChain['decisions'] = [];
  const ownershipCache = new Map<string, Awaited<ReturnType<typeof resolvePageOwnership>>>();

  const relatedFindings = await repo.listFindingsForDecisions(uniqueDecisions.map((d) => d.id));
  for (const rf of relatedFindings) {
    const ctx = parseContext(rf.context);
    if (rf.target_type === 'bitbucket-pr') {
      if (!(await canViewPrRef(rf.target_id))) continue;
      const prRef: EntityRef = {
        kind: 'pr',
        id: rf.target_id,
        title: ctx?.prTitle ?? rf.target_id,
        url: ctx?.prUrl,
      };
      const pageId = byDecisionId.get(rf.decision_id)?.page_id;
      addNode(nodes, prRef);
      if (pageId) {
        addLink(links, seenLinks, {
          from: prRef,
          to: { kind: 'page', id: pageId },
          relation: 'governed_by',
          source: 'derived',
        });
      }
    }
  }

  for (const d of uniqueDecisions) {
    const pageRef: EntityRef = {
      kind: 'page',
      id: d.page_id,
      title: d.page_title,
      url: d.page_url || undefined,
    };
    addNode(nodes, pageRef);

    if (!ownershipCache.has(d.page_id)) {
      ownershipCache.set(d.page_id, await resolvePageOwnership(d.page_id, { useTwg: useUser }));
    }
    const own = ownershipCache.get(d.page_id);
    if (own?.owner) {
      const ownerRef: EntityRef = {
        kind: 'user',
        id: own.owner.accountId,
        title: own.owner.displayName ?? own.owner.accountId,
      };
      addNode(nodes, ownerRef);
      addLink(links, seenLinks, {
        from: pageRef,
        to: ownerRef,
        relation: 'owned_by',
        source: own.source === 'twg' ? 'twg' : 'rest',
      });
    }
    if (own?.team?.name) {
      const teamRef: EntityRef = { kind: 'team', id: own.team.id || own.team.name, title: own.team.name };
      addNode(nodes, teamRef);
      addLink(links, seenLinks, { from: pageRef, to: teamRef, relation: 'owned_by_team', source: 'twg' });
    }

    decisionViews.push({
      id: d.id,
      statement: d.statement,
      rationale: d.rationale,
      quote: d.source_quote,
      status: d.status ?? 'active',
      pageId: d.page_id,
      pageTitle: d.page_title,
      pageUrl: d.page_url,
      ownerName: own?.owner?.displayName,
      ownerAccountId: own?.owner?.accountId ?? (d.owner_account_id || undefined),
      teamName: own?.team?.name ?? (d.owner_team_name || undefined),
    });
  }

  const summary =
    decisionViews.length === 0
      ? `No documented decisions found in the chain for "${target}".`
      : `Found ${decisionViews.length} documented decision(s) across ${ownershipCache.size} source page(s) with ${links.length} relationship link(s).`;

  return {
    target,
    nodes: Array.from(nodes.values()),
    links,
    decisions: decisionViews,
    summary,
  };
}
