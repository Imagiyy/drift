import api, { assumeTrustedRoute, route } from '@forge/api';

export interface ConfluencePage {
  id: string;
  title: string;
  spaceKey: string;
  version: number;
  ownerId: string;
  url: string;
  storage: string;
}

interface HttpResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

async function getJson<T>(res: HttpResponse, what: string): Promise<T> {
  if (!res.ok) throw new Error(`Confluence ${what} failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

async function spaceKeyFor(spaceId: string): Promise<string> {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces/${spaceId}`);
  const space = await getJson<{ key: string }>(res, `space ${spaceId}`);
  return space.key;
}

/** Returns undefined when the page is gone (deleted, or the app lost access). */
export async function getPage(pageId: string): Promise<ConfluencePage | undefined> {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`);
  if (res.status === 404) return undefined;
  const p = await getJson<{
    id: string;
    title: string;
    spaceId: string;
    status: string;
    ownerId?: string;
    authorId?: string;
    version: { number: number };
    body?: { storage?: { value?: string } };
    _links?: { webui?: string; base?: string };
  }>(res, `page ${pageId}`);
  if (p.status !== 'current') return undefined;
  const base = p._links?.base ?? '';
  return {
    id: p.id,
    title: p.title,
    spaceKey: await spaceKeyFor(p.spaceId),
    version: p.version.number,
    ownerId: p.ownerId ?? p.authorId ?? '',
    url: `${base}${p._links?.webui ?? ''}`,
    storage: p.body?.storage?.value ?? '',
  };
}

/** All current page ids in a space (follows cursor pagination). */
export async function listSpacePageIds(spaceKey: string, max = 1000, asUser = false): Promise<string[]> {
  const client = asUser ? api.asUser() : api.asApp();
  const sres = await client.requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}`);
  const spaces = await getJson<{ results: Array<{ id: string }> }>(sres, `space ${spaceKey}`);
  const spaceId = spaces.results[0]?.id;
  if (!spaceId) throw new Error(`Space "${spaceKey}" not found or not visible to Drift`);

  const ids: string[] = [];
  let res = await client.requestConfluence(route`/wiki/api/v2/spaces/${spaceId}/pages?limit=250&status=current`);
  for (;;) {
    const page: { results: Array<{ id: string }>; _links?: { next?: string } } = await getJson(res, 'page list');
    ids.push(...page.results.map((r) => r.id));
    const next = page._links?.next;
    if (!next || ids.length >= max) break;
    // `next` is an Atlassian-issued relative URL, safe to follow as-is.
    res = await client.requestConfluence(assumeTrustedRoute(next));
  }
  return ids.slice(0, max);
}

export interface ConfluenceSpaceSummary {
  id: string;
  key: string;
  name: string;
}

/** List current Confluence spaces visible to the caller (asUser) or app, plus whether lookup succeeded. */
export async function listSpacesWithStatus(
  asUser = true,
  limit = 100,
): Promise<{ spaces: ConfluenceSpaceSummary[]; available: boolean }> {
  try {
    const client = asUser ? api.asUser() : api.asApp();
    const safeLimit = Math.max(1, Math.min(250, Math.trunc(Number(limit) || 100)));
    const res = await client.requestConfluence(route`/wiki/api/v2/spaces?limit=${String(safeLimit)}&status=current`);
    if (!res) return { spaces: [], available: false };
    if (!res.ok) return { spaces: [], available: true };
    const data = (await res.json()) as { results?: Array<{ id: string; key: string; name: string }> };
    return {
      spaces: (data.results ?? []).map((s) => ({ id: s.id, key: s.key, name: s.name })),
      available: true,
    };
  } catch {
    return { spaces: [], available: false };
  }
}

/** List current Confluence spaces visible to the caller (asUser) or app. */
export async function listSpaces(asUser = true, limit = 100): Promise<ConfluenceSpaceSummary[]> {
  const { spaces } = await listSpacesWithStatus(asUser, limit);
  return spaces;
}

/**
 * Resolve space keys visible to the current user (`asUser()`).
 * Returns `undefined` when Confluence REST is unavailable in the caller context.
 */
export async function listVisibleSpaceKeysAsUser(limit = 250): Promise<Set<string> | undefined> {
  try {
    const safeLimit = Math.max(1, Math.min(250, Math.trunc(Number(limit) || 250)));
    const res = await api
      .asUser()
      .requestConfluence(route`/wiki/api/v2/spaces?limit=${String(safeLimit)}&status=current`);
    if (!res) return undefined;
    if (!res.ok) return new Set();
    const data = (await res.json()) as { results?: Array<{ key: string }> };
    return new Set((data.results ?? []).map((s) => s.key));
  } catch {
    return undefined;
  }
}

/** Verify whether the invoking user can view a Confluence page (`asUser()`). */
export async function canViewPageAsUser(pageId: string): Promise<boolean> {
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`);
  return res.ok;
}

/**
 * Update a Confluence page content property used by `confluence:contentBylineItem`
 * (`contentPropertyKey: 'drift-byline'`) so the page byline displays live counts.
 */
export async function updateBylineProperty(pageId: string, title: string, tooltip?: string): Promise<void> {
  const key = 'drift-byline';
  const existingRes = await api
    .asApp()
    .requestConfluence(route`/wiki/api/v2/pages/${pageId}/properties?key=${key}&limit=1`);
  if (existingRes.status === 404) return;
  const existing = await getJson<{
    results?: Array<{ id: string; version?: { number?: number } }>;
  }>(existingRes, `get property ${key}`);
  const current = existing.results?.[0];
  const value = { title: title.slice(0, 80), tooltip: (tooltip ?? title).slice(0, 160) };

  if (current?.id) {
    const nextVersion = (current.version?.number ?? 1) + 1;
    const putRes = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}/properties/${current.id}`, {
      method: 'PUT',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, value, version: { number: nextVersion } }),
    });
    if (!putRes.ok) {
      throw new Error(
        `Confluence update property ${key} failed: ${putRes.status} ${(await putRes.text()).slice(0, 300)}`,
      );
    }
    return;
  }

  const postRes = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}/properties`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, value }),
  });
  if (!postRes.ok) {
    throw new Error(
      `Confluence create property ${key} failed: ${postRes.status} ${(await postRes.text()).slice(0, 300)}`,
    );
  }
}
