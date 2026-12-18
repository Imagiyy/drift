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
  const webui = p._links?.webui ?? '';
  const url = base && webui ? `${base.replace(/\/$/, '')}${webui.startsWith('/') ? '' : '/'}${webui}` : webui;
  return {
    id: p.id,
    title: p.title,
    spaceKey: await spaceKeyFor(p.spaceId),
    version: p.version.number,
    ownerId: p.ownerId ?? p.authorId ?? '',
    url,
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

const MAX_SPACES = 2000;

/** List current Confluence spaces visible to the caller (asUser) or app, following cursor pagination. */
export async function listSpacesWithStatus(
  asUser = true,
  limit = MAX_SPACES,
): Promise<{ spaces: ConfluenceSpaceSummary[]; available: boolean }> {
  try {
    const client = asUser ? api.asUser() : api.asApp();
    const max = Math.max(1, Math.min(MAX_SPACES, Math.trunc(Number(limit) || MAX_SPACES)));
    const pageLimit = Math.min(250, max);
    const spaces: ConfluenceSpaceSummary[] = [];
    let res = await client.requestConfluence(route`/wiki/api/v2/spaces?limit=${String(pageLimit)}&status=current`);

    for (;;) {
      if (!res?.ok) return { spaces: [], available: false };
      const data = (await res.json()) as {
        results?: Array<{ id: string; key: string; name: string }>;
        _links?: { next?: string };
      };
      for (const s of data.results ?? []) {
        spaces.push({ id: s.id, key: s.key, name: s.name });
      }
      const next = data._links?.next;
      if (!next || spaces.length >= max) break;
      res = await client.requestConfluence(assumeTrustedRoute(next));
    }

    return { spaces: spaces.slice(0, max), available: true };
  } catch {
    return { spaces: [], available: false };
  }
}

/** List current Confluence spaces visible to the caller (asUser) or app. */
export async function listSpaces(asUser = true, limit = MAX_SPACES): Promise<ConfluenceSpaceSummary[]> {
  const { spaces } = await listSpacesWithStatus(asUser, limit);
  return spaces;
}

/**
 * Resolve space keys visible to the current user (`asUser()`).
 * Returns `undefined` on API error or unavailability so callers can fail closed.
 */
export async function listVisibleSpaceKeysAsUser(limit = MAX_SPACES): Promise<Set<string> | undefined> {
  const { spaces, available } = await listSpacesWithStatus(true, limit);
  return available ? new Set(spaces.map((s) => s.key)) : undefined;
}

/** Verify whether the invoking user can view a Confluence page (`asUser()`). Fails closed on error. */
export async function canViewPageAsUser(pageId: string): Promise<boolean> {
  try {
    const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`);
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

async function filterPagesIndividualAsUser(pageIds: string[]): Promise<Set<string>> {
  const accessible = new Set<string>();
  const batchSize = 10;
  for (let i = 0; i < pageIds.length; i += batchSize) {
    const chunk = pageIds.slice(i, i + batchSize);
    const checks = await Promise.all(
      chunk.map(async (id) => ({
        id,
        ok: await canViewPageAsUser(id),
      })),
    );
    for (const c of checks) {
      if (c.ok) accessible.add(c.id);
    }
  }
  return accessible;
}

/**
 * Check page-level read access (`asUser()`) across unique Confluence page IDs.
 * Batches numeric Confluence IDs (`GET /wiki/api/v2/pages?id=...`, up to 50 per
 * request) and falls back to individual `canViewPageAsUser` checks safely.
 */
export async function filterAccessiblePageIdsAsUser(pageIds: string[]): Promise<Set<string>> {
  const unique = Array.from(new Set(pageIds.filter((id) => id && !id.startsWith('repo:'))));
  if (unique.length === 0) return new Set();

  const numericIds = unique.filter((id) => /^\d+$/.test(id));
  const nonNumericIds = unique.filter((id) => !/^\d+$/.test(id));
  const accessible = new Set<string>();

  for (let i = 0; i < numericIds.length; i += 50) {
    const chunk = numericIds.slice(i, i + 50);
    if (chunk.length === 1) {
      if (await canViewPageAsUser(chunk[0]!)) accessible.add(chunk[0]!);
      continue;
    }
    try {
      const params = new URLSearchParams({ status: 'current', limit: '250' });
      for (const id of chunk) params.append('id', id);
      const res = await api.asUser().requestConfluence(assumeTrustedRoute(`/wiki/api/v2/pages?${params.toString()}`));
      if (res?.ok) {
        const data = (await res.json()) as { results?: Array<{ id?: string | number }> };
        for (const row of data.results ?? []) {
          if (row.id !== undefined) accessible.add(String(row.id));
        }
        continue;
      }
    } catch {
      // Fall back to individual fail-closed checks below.
    }
    const individual = await filterPagesIndividualAsUser(chunk);
    for (const id of individual) accessible.add(id);
  }

  if (nonNumericIds.length > 0) {
    const individual = await filterPagesIndividualAsUser(nonNumericIds);
    for (const id of individual) accessible.add(id);
  }

  return accessible;
}

/**
 * Batch-check which indexed Confluence page IDs still exist with `status=current` (`asApp()`).
 * Returns `undefined` if any lookup fails with a non-404 API error so callers never purge on transient outages.
 */
export async function findExistingCurrentPageIdsAsApp(pageIds: string[]): Promise<Set<string> | undefined> {
  const unique = Array.from(new Set(pageIds.filter((id) => id && !id.startsWith('repo:'))));
  if (unique.length === 0) return new Set();

  const numericIds = unique.filter((id) => /^\d+$/.test(id));
  const nonNumericIds = unique.filter((id) => !/^\d+$/.test(id));
  const existing = new Set<string>();

  try {
    for (let i = 0; i < numericIds.length; i += 50) {
      const chunk = numericIds.slice(i, i + 50);
      const params = new URLSearchParams({ status: 'current', limit: '250' });
      for (const id of chunk) params.append('id', id);
      const res = await api.asApp().requestConfluence(assumeTrustedRoute(`/wiki/api/v2/pages?${params.toString()}`));
      if (!res?.ok) return undefined;
      const data = (await res.json()) as { results?: Array<{ id?: string | number }> };
      for (const row of data.results ?? []) {
        if (row.id !== undefined) existing.add(String(row.id));
      }
    }

    for (const id of nonNumericIds) {
      const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${id}`);
      if (res.status === 404) continue;
      if (!res.ok) return undefined;
      const p = (await res.json()) as { status?: string };
      if (!p.status || p.status === 'current') existing.add(id);
    }

    return existing;
  } catch {
    return undefined;
  }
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
    results?: Array<{ id: string; value?: { title?: string; tooltip?: string }; version?: { number?: number } }>;
  }>(existingRes, `get property ${key}`);
  const current = existing.results?.[0];
  const value = { title: title.slice(0, 80), tooltip: (tooltip ?? title).slice(0, 160) };

  if (current?.id) {
    if (current.value?.title === value.title && current.value?.tooltip === value.tooltip) {
      return;
    }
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
