import api from '@forge/api';
import { errMessage, log } from '../lib/log';
import type { Team } from '../types/graph';

interface TwgCypherResponse {
  data?: {
    cypherQuery?: {
      edges?: Array<{
        node?: {
          columns?: Array<{
            value?: {
              id?: string;
              displayName?: string;
              title?: string;
              url?: string;
            };
          }>;
        };
      }>;
    };
  };
  errors?: Array<{ message?: string }>;
}

const USER_TEAMS_QUERY = `
  query UserTeamsQuery($cypherQuery: String!, $params: CypherRequestParams) {
    cypherQuery(query: $cypherQuery, params: $params) {
      edges {
        node {
          columns {
            value {
              ... on CypherQueryResultNode {
                id
                ... on AtlassianTeam {
                  displayName
                }
              }
            }
          }
        }
      }
    }
  }
`;

/**
 * Query Atlassian Teamwork Graph (`asUser`) for teams the account belongs to.
 * Returns `[]` safely when called outside a user context, missing admin consent,
 * or if the Teamwork Graph API is unavailable on the tenant.
 */
export async function queryUserTeamsViaTwg(accountId: string): Promise<Team[]> {
  if (!accountId.trim()) return [];
  try {
    const res = await api.asUser().requestTeamworkGraph(USER_TEAMS_QUERY, {
      cypherQuery:
        'MATCH (u:AtlassianUser {ari: $ari})-[:atlassian_user_is_in_atlassian_team]->(t:AtlassianTeam) RETURN t',
      params: { ari: `ari:cloud:identity::user/${accountId.trim()}` },
    });
    if (!res.ok) {
      log.warn('twg.teams.http_error', { status: res.status });
      return [];
    }
    const json = (await res.json()) as TwgCypherResponse;
    if (json.errors?.length) {
      log.warn('twg.teams.graphql_error', { count: json.errors.length });
      return [];
    }

    const teams: Team[] = [];
    for (const edge of json.data?.cypherQuery?.edges ?? []) {
      const val = edge.node?.columns?.[0]?.value;
      if (val?.id && val.displayName) {
        teams.push({ id: val.id, name: val.displayName });
      }
    }
    return teams;
  } catch (e) {
    // Expected in headless triggers/consumers without an active user session.
    log.info('twg.teams.fallback', { error: errMessage(e) });
    return [];
  }
}
