import api, { route } from '@forge/api';
import { adfToText } from '../lib/text';

export interface JiraIssue {
  key: string;
  summary: string;
  description: string;
  issueType: string;
  status: string;
  labels: string[];
}

export async function getIssue(issueKey: string, asUser = false): Promise<JiraIssue | undefined> {
  const client = asUser ? api.asUser() : api.asApp();
  const res = await client.requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,description,issuetype,status,labels`,
  );
  if (res.status === 404 || (asUser && (res.status === 401 || res.status === 403))) return undefined;
  if (!res.ok) throw new Error(`Jira get issue ${issueKey} failed: ${res.status} ${await res.text()}`);
  const json = (await res.json()) as {
    key: string;
    fields: {
      summary?: string;
      description?: unknown;
      issuetype?: { name?: string };
      status?: { name?: string };
      labels?: string[];
    };
  };
  return {
    key: json.key,
    summary: json.fields.summary ?? '',
    description: adfToText(json.fields.description),
    issueType: json.fields.issuetype?.name ?? '',
    status: json.fields.status?.name ?? '',
    labels: json.fields.labels ?? [],
  };
}

export async function addComment(issueKey: string, adfBody: object): Promise<void> {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: adfBody }),
  });
  if (!res.ok) throw new Error(`Jira comment on ${issueKey} failed: ${res.status} ${await res.text()}`);
}

export interface JiraRemoteLink {
  title: string;
  url: string;
}

export async function getIssueRemoteLinks(issueKey: string, asUser = false): Promise<JiraRemoteLink[]> {
  const client = asUser ? api.asUser() : api.asApp();
  const res = await client.requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`);
  if (res.status === 404 || res.status === 403 || !res.ok) return [];
  const items = (await res.json()) as Array<{ object?: { title?: string; url?: string } }>;
  return items
    .map((item) => ({ title: item.object?.title ?? '', url: item.object?.url ?? '' }))
    .filter((item) => Boolean(item.url));
}

export async function createIssueTask(input: {
  projectKey: string;
  summary: string;
  descriptionAdf: object;
  assigneeAccountId?: string;
  labels?: string[];
}): Promise<{ id: string; key: string }> {
  const baseFields: Record<string, unknown> = {
    project: { key: input.projectKey },
    summary: input.summary.slice(0, 255),
    issuetype: { name: 'Task' },
    description: input.descriptionAdf,
    labels: input.labels ?? ['drift', 'stale-decision'],
  };

  const fields = input.assigneeAccountId
    ? { ...baseFields, assignee: { accountId: input.assigneeAccountId } }
    : baseFields;

  let res = await api.asApp().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });

  // Fallback without assignee if the page owner isn't assignable in the target Jira project.
  if (!res.ok && input.assigneeAccountId && (res.status === 400 || res.status === 403)) {
    res = await api.asApp().requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: baseFields }),
    });
  }

  if (!res.ok) throw new Error(`Jira create task failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as { id: string; key: string };
}

export interface JiraProjectSummary {
  id: string;
  key: string;
  name: string;
}

/** List accessible Jira projects (for stale-task project routing and Settings UI). */
export async function listJiraProjects(asUser = false, limit = 25): Promise<JiraProjectSummary[]> {
  try {
    const client = asUser ? api.asUser() : api.asApp();
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(Number(limit) || 25)));
    const res = await client.requestJira(route`/rest/api/3/project/search?maxResults=${String(safeLimit)}`);
    if (!res?.ok) return [];
    const data = (await res.json()) as { values?: Array<{ id?: string; key?: string; name?: string }> };
    return (data.values ?? [])
      .filter((p): p is { id: string; key: string; name: string } => Boolean(p.key))
      .map((p) => ({ id: p.id ?? p.key, key: p.key, name: p.name ?? p.key }));
  } catch {
    return [];
  }
}

/** Check whether the invoking user holds global Jira ADMINISTER permission (`asUser()`). */
export async function isJiraAdminAsUser(): Promise<boolean> {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
  if (!res.ok) return false;
  const json = (await res.json()) as {
    permissions?: {
      ADMINISTER?: { havePermission?: boolean };
    };
  };
  return Boolean(json.permissions?.ADMINISTER?.havePermission);
}

export function issueText(issue: JiraIssue): string {
  return [
    `${issue.issueType}: ${issue.summary}`,
    issue.labels.length ? `Labels: ${issue.labels.join(', ')}` : '',
    issue.description,
  ]
    .filter(Boolean)
    .join('\n\n');
}
