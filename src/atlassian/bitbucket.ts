import api, { route } from '@forge/api';

export interface BitbucketPullRequest {
  id: number;
  title: string;
  description: string;
  state: string;
  sourceBranch: string;
  sourceCommit: string;
  destinationBranch: string;
  url: string;
  authorAccountId: string;
}

export interface BitbucketComment {
  id: number;
  raw: string;
}

export interface BitbucketTreeEntry {
  path: string;
  type: 'commit_file' | 'commit_directory' | string;
}

interface HttpResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

async function getJson<T>(res: HttpResponse, what: string): Promise<T> {
  if (!res.ok) throw new Error(`Bitbucket ${what} failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

export async function getPullRequest(
  workspace: string,
  repoSlug: string,
  prId: number,
): Promise<BitbucketPullRequest | undefined> {
  const res = await api
    .asApp()
    .requestBitbucket(route`/2.0/repositories/${workspace}/${repoSlug}/pullrequests/${String(prId)}`);
  if (res.status === 404) return undefined;
  const pr = await getJson<{
    id: number;
    title?: string;
    description?: string;
    state?: string;
    source?: { branch?: { name?: string }; commit?: { hash?: string } };
    destination?: { branch?: { name?: string } };
    links?: { html?: { href?: string } };
    author?: { account_id?: string };
  }>(res, `PR ${prId}`);

  return {
    id: pr.id,
    title: pr.title ?? '',
    description: pr.description ?? '',
    state: pr.state ?? 'OPEN',
    sourceBranch: pr.source?.branch?.name ?? '',
    sourceCommit: pr.source?.commit?.hash ?? '',
    destinationBranch: pr.destination?.branch?.name ?? '',
    url: pr.links?.html?.href ?? '',
    authorAccountId: pr.author?.account_id ?? '',
  };
}

/** Verify whether the invoking user can view a Bitbucket PR (`asUser()`). Fails closed on missing scopes or error. */
export async function canViewPullRequestAsUser(workspace: string, repoSlug: string, prId: number): Promise<boolean> {
  try {
    const res = await api
      .asUser()
      .requestBitbucket(route`/2.0/repositories/${workspace}/${repoSlug}/pullrequests/${String(prId)}`);
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function getPullRequestDiff(workspace: string, repoSlug: string, prId: number): Promise<string> {
  const res = await api
    .asApp()
    .requestBitbucket(route`/2.0/repositories/${workspace}/${repoSlug}/pullrequests/${String(prId)}/diff`);
  if (res.status === 404) return '';
  if (!res.ok) {
    throw new Error(`Bitbucket PR ${prId} diff failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
  }
  return res.text();
}

export async function listPullRequestComments(
  workspace: string,
  repoSlug: string,
  prId: number,
): Promise<BitbucketComment[]> {
  const res = await api
    .asApp()
    .requestBitbucket(
      route`/2.0/repositories/${workspace}/${repoSlug}/pullrequests/${String(prId)}/comments?pagelen=50`,
    );
  if (res.status === 404) return [];
  const data = await getJson<{ values?: Array<{ id: number; content?: { raw?: string } }> }>(
    res,
    `PR ${prId} comments`,
  );
  return (data.values ?? []).map((c) => ({ id: c.id, raw: c.content?.raw ?? '' }));
}

export async function addPullRequestComment(
  workspace: string,
  repoSlug: string,
  prId: number,
  rawMarkdown: string,
): Promise<void> {
  const res = await api
    .asApp()
    .requestBitbucket(route`/2.0/repositories/${workspace}/${repoSlug}/pullrequests/${String(prId)}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: { raw: rawMarkdown } }),
    });
  if (!res.ok) {
    throw new Error(`Bitbucket add PR comment failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
  }
}

export type AdrDirName = 'decisions' | 'adr';

export async function listAdrFiles(
  workspace: string,
  repoSlug: string,
  ref: string,
  dir: AdrDirName,
): Promise<BitbucketTreeEntry[]> {
  const res = await api
    .asApp()
    .requestBitbucket(route`/2.0/repositories/${workspace}/${repoSlug}/src/${ref}/docs/${dir}?pagelen=50`);
  if (res.status === 404 || res.status === 403) return [];
  const data = await getJson<{ values?: Array<{ path: string; type: string }> }>(res, `list docs/${dir}`);
  return (data.values ?? []).filter((e) => e.type === 'commit_file' && /\.md$/i.test(e.path));
}

export async function getAdrFile(
  workspace: string,
  repoSlug: string,
  ref: string,
  dir: AdrDirName,
  fileName: string,
): Promise<string | undefined> {
  const res = await api
    .asApp()
    .requestBitbucket(route`/2.0/repositories/${workspace}/${repoSlug}/src/${ref}/docs/${dir}/${fileName}`);
  if (res.status === 404 || res.status === 403) return undefined;
  if (!res.ok) {
    throw new Error(`Bitbucket read docs/${dir}/${fileName} failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
  }
  return res.text();
}
