#!/usr/bin/env node
/**
 * Seeds or resets a dev site with the Lumen Pay demo data.
 *
 *   ATLASSIAN_SITE=your-site.atlassian.net \
 *   ATLASSIAN_EMAIL=you@example.com \
 *   ATLASSIAN_API_TOKEN=... \
 *   CONFLUENCE_SPACE=ENG JIRA_PROJECT=PAY \
 *   node scripts/seed/index.mjs [pages|issues|bitbucket|wipe|reset|all]
 *
 * Create the Jira project (key PAY, any software template) in the UI first.
 * The Confluence space is created if missing. Re-running skips pages that exist.
 */
import { adf, createClient, getAtlassianConfig } from './atlassian.mjs';
import { seedBitbucket } from './bitbucket.mjs';
import { issues } from './data/issues.mjs';
import { pages } from './data/pages.mjs';
import { wipeSeededConfluencePages, wipeSeededJiraIssues } from './reset.mjs';

const SPACE = process.env.CONFLUENCE_SPACE ?? 'ENG';
const PROJECT = process.env.JIRA_PROJECT ?? 'PAY';
const what = process.argv[2] ?? 'all';

const VALID = new Set(['pages', 'issues', 'bitbucket', 'wipe', 'reset', 'all']);
if (!VALID.has(what)) {
  console.error(`Usage: node scripts/seed/index.mjs [pages|issues|bitbucket|wipe|reset|all]`);
  process.exit(1);
}

const call = what === 'bitbucket' ? undefined : createClient(getAtlassianConfig());

async function ensureSpace() {
  const found = await call('GET', `/wiki/api/v2/spaces?keys=${encodeURIComponent(SPACE)}`);
  if (found.results?.[0]) return found.results[0].id;
  console.log(`Creating space ${SPACE}…`);
  await call('POST', '/wiki/rest/api/space', { key: SPACE, name: 'Lumen Pay Engineering' });
  const again = await call('GET', `/wiki/api/v2/spaces?keys=${SPACE}`);
  return again.results[0].id;
}

async function seedPages() {
  const spaceId = await ensureSpace();
  for (const p of pages) {
    const existing = await call(
      'GET',
      `/wiki/api/v2/spaces/${spaceId}/pages?title=${encodeURIComponent(p.title)}&limit=1`,
    );
    if (existing.results?.length) {
      console.log(`= page exists: ${p.title}`);
      continue;
    }
    await call('POST', '/wiki/api/v2/pages', {
      spaceId,
      status: 'current',
      title: p.title,
      body: { representation: 'storage', value: p.body.trim() },
    });
    console.log(`+ page: ${p.title}`);
  }
}

async function seedIssues() {
  for (const i of issues) {
    const created = await call('POST', '/rest/api/3/issue', {
      fields: {
        project: { key: PROJECT },
        summary: i.summary,
        issuetype: { name: 'Task' },
        description: adf(i.description),
      },
    });
    console.log(`+ ${created.key}: ${i.summary}   [expect ${i.expect}]`);
  }
}

if (what === 'wipe' || what === 'reset') {
  await wipeSeededJiraIssues(call, PROJECT);
  await wipeSeededConfluencePages(call, SPACE);
}
if (what === 'pages' || what === 'reset' || what === 'all') await seedPages();
if (what === 'issues' || what === 'reset' || what === 'all') await seedIssues();
if (what === 'bitbucket' || what === 'all') await seedBitbucket();
console.log('Done.');
