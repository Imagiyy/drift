import api from '@forge/api';
import { errMessage, log } from '../lib/log';
import type { Team } from '../types/graph';

interface TwgUserTeamsResponse {
  data?: {
    atlassianUserInTeams?: {
      edges?: Array<{
        node?: {
          id?: string;
          displayName?: string;
        };
      }>;
    };
  };
  errors?: Array<{ message?: string; extensions?: { code?: string } }>;
}

const USER_TEAMS_QUERY = `
  query drift_userTeams($userId: ID!) {
    atlassianUserInTeams(userId: $userId, first: 20) {
      edges {
        node {
          ... on AtlassianTeam {
            id
            displayName
          }
        }
      }
    }
  }
`;

/**
 * Query Atlassian Teamwork Graph (`asUser`) via the curated `atlassianUserInTeams`
 * GraphQL query. Returns `[]` safely when called outside a user context, missing admin
 * consent, or if the Teamwork Graph API is unavailable on the tenant.
 */
export async function queryUserTeamsViaTwg(accountId: string): Promise<Team[]> {
  if (!accountId.trim()) return [];
  try {
    const res = await api.asUser().requestTeamworkGraph(USER_TEAMS_QUERY, {
      userId: `ari:cloud:identity::user/${accountId.trim()}`,
    });
    if (!res.ok) {
      log.warn('twg.teams.http_error', { status: res.status });
      return [];
    }
    const json = (await res.json()) as TwgUserTeamsResponse;
    if (json.errors?.length) {
      log.warn('twg.teams.graphql_error', {
        count: json.errors.length,
        errors: json.errors.slice(0, 3).map((err) => ({
          code: err.extensions?.code ?? '',
          message: (err.message ?? '').slice(0, 160),
        })),
      });
      return [];
    }

    const teams: Team[] = [];
    for (const edge of json.data?.atlassianUserInTeams?.edges ?? []) {
      const node = edge.node;
      if (node?.id && node.displayName) {
        teams.push({ id: node.id, name: node.displayName });
      }
    }
    return teams;
  } catch (e) {
    // Expected in headless triggers/consumers without an active user session.
    log.info('twg.teams.fallback', { error: errMessage(e) });
    return [];
  }
}
