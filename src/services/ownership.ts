import { queryUserTeamsViaTwg } from '../atlassian/teamworkGraph';
import { getUserProfile } from '../atlassian/users';
import * as repo from '../db/repo';
import type { Owner, OwnershipInfo, Team } from '../types/graph';

/**
 * Resolve page owner and team (`page -> owner -> team`) via Teamwork Graph when
 * running in a user context, falling back cleanly to cached DB + REST user lookup.
 */
export async function resolvePageOwnership(
  pageId: string,
  opts: { useTwg?: boolean; refresh?: boolean; userCache?: Map<string, Owner | undefined> } = {},
): Promise<OwnershipInfo | undefined> {
  const page = await repo.getPage(pageId);
  if (!page) return undefined;

  let owner: Owner | undefined;
  if (page.owner_account_id) {
    if (opts.userCache?.has(page.owner_account_id)) {
      owner = opts.userCache.get(page.owner_account_id);
    } else {
      owner = await getUserProfile(page.owner_account_id);
      opts.userCache?.set(page.owner_account_id, owner);
    }
  }
  const links = await repo.listLinksForEntity('page', pageId);
  const cachedTeamLink = links.find((l) => l.relation === 'owned_by_team' && l.to.kind === 'team');

  if (!opts.refresh && (page.team_id || page.owner_team_name) && cachedTeamLink) {
    return {
      pageId,
      owner,
      team: {
        id: page.team_id || cachedTeamLink.to.id,
        name: page.owner_team_name || cachedTeamLink.to.title || '',
      },
      source: 'cache',
    };
  }

  let team: Team | undefined =
    page.owner_team_name || page.team_id ? { id: page.team_id ?? '', name: page.owner_team_name ?? '' } : undefined;
  let source: OwnershipInfo['source'] = team ? 'cache' : 'rest';

  if (owner) {
    await repo.upsertLink({
      from: { kind: 'page', id: page.page_id, title: page.title, url: page.url },
      to: { kind: 'user', id: owner.accountId, title: owner.displayName },
      relation: 'owned_by',
      source: 'rest',
    });

    if (opts.useTwg && (!team || opts.refresh)) {
      const twgTeams = await queryUserTeamsViaTwg(owner.accountId);
      const primary = twgTeams[0];
      if (primary) {
        team = primary;
        source = 'twg';
        await repo.updatePageTeam(page.page_id, primary.id, primary.name);
        await repo.upsertLink({
          from: { kind: 'page', id: page.page_id, title: page.title, url: page.url },
          to: { kind: 'team', id: primary.id, title: primary.name },
          relation: 'owned_by_team',
          source: 'twg',
        });
      }
    }
  }

  return { pageId, owner, team, source };
}
