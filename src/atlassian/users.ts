import api, { route } from '@forge/api';
import type { Owner } from '../types/graph';

const USER_TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { owner: Owner; expiresAt: number }>();

export function resetUsersCache(): void {
  cache.clear();
}

/** Resolve an Atlassian `accountId` to a display name via Jira REST, cached in memory. */
export async function getUserProfile(accountId: string): Promise<Owner | undefined> {
  const cleanId = accountId.trim();
  if (!cleanId) return undefined;

  const hit = cache.get(cleanId);
  if (hit && hit.expiresAt > Date.now()) return hit.owner;

  try {
    const res = await api.asApp().requestJira(route`/rest/api/3/user?accountId=${cleanId}`);
    if (!res.ok) {
      return { accountId: cleanId };
    }
    const json = (await res.json()) as { accountId?: string; displayName?: string };
    const owner: Owner = {
      accountId: json.accountId ?? cleanId,
      displayName: json.displayName || undefined,
    };
    cache.set(cleanId, { owner, expiresAt: Date.now() + USER_TTL_MS });
    return owner;
  } catch {
    return { accountId: cleanId };
  }
}
