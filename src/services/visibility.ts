import { filterAccessiblePageIdsAsUser, listVisibleSpaceKeysAsUser } from '../atlassian/confluence';
import type { DecisionWithSource } from '../types/decision';

export function isRepoDecision(d: Pick<DecisionWithSource, 'page_id' | 'source_kind'>): boolean {
  return d.source_kind === 'repo' || d.page_id.startsWith('repo:');
}

/**
 * Enforce both Confluence space-level and page-level permissions via `asUser()`.
 * Fails closed: if space lookup fails or throws, zero Confluence decisions are
 * returned (and any restricted page inside a visible space is excluded).
 */
export async function filterVisibleDecisionsForUser(
  decisions: DecisionWithSource[],
  opts: { allowRepo?: boolean; maxPageChecks?: number; visibleSpaceKeys?: Set<string> } = {},
): Promise<DecisionWithSource[]> {
  const allowRepo = opts.allowRepo ?? true;
  const maxPageChecks = opts.maxPageChecks ?? 100;

  const repoDecisions = allowRepo ? decisions.filter((d) => isRepoDecision(d)) : [];
  const confluenceDecisions = decisions.filter((d) => !isRepoDecision(d));
  if (confluenceDecisions.length === 0) return repoDecisions;

  const visibleSpaces = opts.visibleSpaceKeys ?? (await listVisibleSpaceKeysAsUser());
  if (!visibleSpaces || visibleSpaces.size === 0) {
    // Fail closed whenever Confluence spaces are unavailable or user has 0 accessible spaces.
    return repoDecisions;
  }

  const inVisibleSpaces = confluenceDecisions.filter((d) => Boolean(d.space_key) && visibleSpaces.has(d.space_key!));
  if (inVisibleSpaces.length === 0) return repoDecisions;

  const uniquePageIds = Array.from(new Set(inVisibleSpaces.map((d) => d.page_id))).slice(0, maxPageChecks);
  const accessiblePages = await filterAccessiblePageIdsAsUser(uniquePageIds);

  return decisions.filter((d) => (isRepoDecision(d) ? allowRepo : accessiblePages.has(d.page_id)));
}
