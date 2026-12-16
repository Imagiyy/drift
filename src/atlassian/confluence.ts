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

const spaceKeyCache = new Map<string, string>();

async function spaceKeyFor(spaceId: string): Promise<string> {
  const cached = spaceKeyCache.get(spaceId);
  if (cached) return cached;
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces/${spaceId}`);
  const space = await getJson<{ key: string }>(res, `space ${spaceId}`);
  spaceKeyCache.set(spaceId, space.key);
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
export async function listSpacePageIds(spaceKey: string, max = 1000): Promise<string[]> {
  const sres = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}`);
  const spaces = await getJson<{ results: Array<{ id: string }> }>(sres, `space ${spaceKey}`);
  const spaceId = spaces.results[0]?.id;
  if (!spaceId) throw new Error(`Space "${spaceKey}" not found or not visible to Drift`);

  const ids: string[] = [];
  let next: string | undefined = undefined;
  let res = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces/${spaceId}/pages?limit=250&status=current`);
  for (;;) {
    const page: { results: Array<{ id: string }>; _links?: { next?: string } } = await getJson(res, 'page list');
    ids.push(...page.results.map((r) => r.id));
    next = page._links?.next;
    if (!next || ids.length >= max) break;
    // `next` is an Atlassian-issued relative URL, safe to follow as-is.
    res = await api.asApp().requestConfluence(assumeTrustedRoute(next));
  }
  return ids.slice(0, max);
}
