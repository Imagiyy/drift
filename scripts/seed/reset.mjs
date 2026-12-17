import { issues } from './data/issues.mjs';
import { pages } from './data/pages.mjs';

export async function wipeSeededConfluencePages(call, spaceKey) {
  const found = await call('GET', `/wiki/api/v2/spaces?keys=${encodeURIComponent(spaceKey)}`);
  const spaceId = found.results?.[0]?.id;
  if (!spaceId) {
    console.log(`= Space ${spaceKey} not found; skipping Confluence wipe.`);
    return 0;
  }

  let deleted = 0;
  for (const p of pages) {
    const existing = await call(
      'GET',
      `/wiki/api/v2/spaces/${spaceId}/pages?title=${encodeURIComponent(p.title)}&limit=5`,
    );
    for (const row of existing.results ?? []) {
      await call('DELETE', `/wiki/api/v2/pages/${row.id}`);
      try {
        await call('DELETE', `/wiki/api/v2/pages/${row.id}?purge=true`);
      } catch {
        // Ignore if purge fails on permissions/retention policy; page is already trashed.
      }
      deleted++;
      console.log(`- Deleted Confluence page ${row.id}: ${p.title}`);
    }
  }
  return deleted;
}

export async function wipeSeededJiraIssues(call, projectKey) {
  const seededSummaries = new Set(issues.map((i) => i.summary));
  let searchRes;
  try {
    searchRes = await call('POST', '/rest/api/3/search/jql', {
      jql: `project = ${projectKey} ORDER BY created DESC`,
      maxResults: 100,
      fields: ['summary'],
    });
  } catch {
    searchRes = await call(
      'GET',
      `/rest/api/3/search?jql=${encodeURIComponent(`project = ${projectKey}`)}&maxResults=100&fields=summary`,
    );
  }

  let deleted = 0;
  for (const issue of searchRes.issues ?? []) {
    const summary = issue.fields?.summary ?? '';
    if (!seededSummaries.has(summary)) continue;
    await call('DELETE', `/rest/api/3/issue/${issue.key}?deleteSubtasks=true`);
    deleted++;
    console.log(`- Deleted Jira issue ${issue.key}: ${summary}`);
  }
  return deleted;
}
