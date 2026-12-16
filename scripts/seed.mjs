#!/usr/bin/env node
/**
 * Seeds a dev site with the Lumen Pay demo data.
 *
 *   ATLASSIAN_SITE=your-site.atlassian.net \
 *   ATLASSIAN_EMAIL=you@example.com \
 *   ATLASSIAN_API_TOKEN=... \
 *   CONFLUENCE_SPACE=ENG JIRA_PROJECT=PAY \
 *   node scripts/seed.mjs [pages|issues|all]
 *
 * Create the Jira project (key PAY, any software template) in the UI first.
 * The Confluence space is created if missing. Re-running skips pages that exist.
 */
import { issues, pages } from './seed-data.mjs';

const { ATLASSIAN_SITE, ATLASSIAN_EMAIL, ATLASSIAN_API_TOKEN } = process.env;
const SPACE = process.env.CONFLUENCE_SPACE ?? 'ENG';
const PROJECT = process.env.JIRA_PROJECT ?? 'PAY';
const what = process.argv[2] ?? 'all';

if (!ATLASSIAN_SITE || !ATLASSIAN_EMAIL || !ATLASSIAN_API_TOKEN) {
  console.error('Set ATLASSIAN_SITE, ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN.');
  process.exit(1);
}

const base = `https://${ATLASSIAN_SITE.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
const auth = `Basic ${Buffer.from(`${ATLASSIAN_EMAIL}:${ATLASSIAN_API_TOKEN}`).toString('base64')}`;

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : {};
}

async function ensureSpace() {
  const found = await call('GET', `/wiki/api/v2/spaces?keys=${SPACE}`);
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

const adf = (text) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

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

if (what === 'pages' || what === 'all') await seedPages();
if (what === 'issues' || what === 'all') await seedIssues();
console.log('Done.');
