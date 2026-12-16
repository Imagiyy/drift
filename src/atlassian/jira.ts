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
  if (res.status === 404) return undefined;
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

export function issueText(issue: JiraIssue): string {
  return [
    `${issue.issueType}: ${issue.summary}`,
    issue.labels.length ? `Labels: ${issue.labels.join(', ')}` : '',
    issue.description,
  ]
    .filter(Boolean)
    .join('\n\n');
}
