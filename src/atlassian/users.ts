import api, { route } from '@forge/api';
import type { Owner } from '../types/graph';

export function resetUsersCache(): void {
  // Stateless per invocation to avoid cross-tenant warm-container cache state.
}

/** Resolve an Atlassian `accountId` to a display name via Jira REST. */
export async function getUserProfile(accountId: string): Promise<Owner | undefined> {
  const cleanId = accountId.trim();
  if (!cleanId) return undefined;

  try {
    const res = await api.asApp().requestJira(route`/rest/api/3/user?accountId=${cleanId}`);
    if (!res?.ok) {
      return { accountId: cleanId };
    }
    const json = (await res.json()) as { accountId?: string; displayName?: string };
    return {
      accountId: json.accountId ?? cleanId,
      displayName: json.displayName || undefined,
    };
  } catch {
    return { accountId: cleanId };
  }
}
