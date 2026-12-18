import { filterAccessiblePageIdsAsUser, listVisibleSpaceKeysAsUser } from '../atlassian/confluence';
import type { DecisionWithSource } from '../types/decision';

export function isRepoDecision(d: Pick<DecisionWithSource, 'page_id' | 'source_kind'>): boolean {
  return d.source_kind === 'repo' || d.page_id.startsWith('repo:');
}

/**
 * Filter decisions to repositories (when `allowRepo`) plus Confluence spaces
 * visible to the invoking user (`asUser()`). Fails closed on Confluence error.
 */
export async function filterByVisibleSpacesForUser(
  decisions: DecisionWithSource[],
  opts: { allowRepo?: boolean; visibleSpaceKeys?: Set<string> } = {},
): Promise<DecisionWithSource[]> {
  const allowRepo = opts.allowRepo ?? true;
  const hasConfluence = decisions.some((d) => !isRepoDecision(d));
  if (!hasConfluence) return allowRepo ? decisions : [];

  const visibleSpaces = opts.visibleSpaceKeys ?? (await listVisibleSpaceKeysAsUser());
  if (!visibleSpaces || visibleSpaces.size === 0) {
    return decisions.filter((d) => isRepoDecision(d) && allowRepo);
  }

  return decisions.filter((d) =>
    isRepoDecision(d) ? allowRepo : Boolean(d.space_key) && visibleSpaces.has(d.space_key!),
  );
}

/**
 * Verify page-level `asUser()` read permissions on an already prioritized/ordered list,
 * checking only enough unique pages to satisfy `limit` (iteratively refilling if
 * any page in a visible space is restricted). Avoids 100+ upfront API calls and
 * avoids truncating decisions past page 100 before ranking.
 */
export async function pickVisibleDecisionsForUser(
  orderedSpaceVisible: DecisionWithSource[],
  limit: number,
  opts: { allowRepo?: boolean } = {},
): Promise<DecisionWithSource[]> {
  const allowRepo = opts.allowRepo ?? true;
  if (limit <= 0 || orderedSpaceVisible.length === 0) return [];

  const verifiedPages = new Map<string, boolean>();
  const kept: DecisionWithSource[] = [];
  let cursor = 0;

  while (cursor < orderedSpaceVisible.length && kept.length < limit) {
    const needed = limit - kept.length;
    const window: DecisionWithSource[] = [];
    const pagesToVerify = new Set<string>();

    // Collect enough candidates (skipping known-restricted pages) to fill `needed`.
    while (cursor < orderedSpaceVisible.length && window.length < needed) {
      const d = orderedSpaceVisible[cursor++]!;
      if (isRepoDecision(d)) {
        if (allowRepo) window.push(d);
        continue;
      }
      const cached = verifiedPages.get(d.page_id);
      if (cached === false) continue;
      window.push(d);
      if (cached === undefined) {
        pagesToVerify.add(d.page_id);
        if (pagesToVerify.size >= 25) break;
      }
    }

    if (pagesToVerify.size > 0) {
      const accessible = await filterAccessiblePageIdsAsUser(Array.from(pagesToVerify));
      for (const id of pagesToVerify) {
        verifiedPages.set(id, accessible.has(id));
      }
    }

    for (const d of window) {
      if (isRepoDecision(d)) {
        kept.push(d);
      } else if (verifiedPages.get(d.page_id)) {
        kept.push(d);
      }
      if (kept.length >= limit) break;
    }
  }

  return kept;
}

/**
 * Enforce both Confluence space-level and page-level permissions (`asUser()`) across
 * an entire list without truncating beyond 100 pages. Fails closed on error.
 */
export async function filterVisibleDecisionsForUser(
  decisions: DecisionWithSource[],
  opts: { allowRepo?: boolean; visibleSpaceKeys?: Set<string> } = {},
): Promise<DecisionWithSource[]> {
  const allowRepo = opts.allowRepo ?? true;
  const inSpaces = await filterByVisibleSpacesForUser(decisions, opts);
  const confluencePageIds = Array.from(new Set(inSpaces.filter((d) => !isRepoDecision(d)).map((d) => d.page_id)));
  if (confluencePageIds.length === 0) return inSpaces;

  const accessiblePages = await filterAccessiblePageIdsAsUser(confluencePageIds);
  return inSpaces.filter((d) => (isRepoDecision(d) ? allowRepo : accessiblePages.has(d.page_id)));
}
