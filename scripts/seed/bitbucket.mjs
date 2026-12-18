import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pullRequests } from './data/pullRequests.mjs';

function getBitbucketConfig() {
  const workspace = process.env.BITBUCKET_WORKSPACE;
  const repo = process.env.BITBUCKET_REPO ?? 'lumen-payments';
  const email = process.env.BITBUCKET_EMAIL ?? process.env.ATLASSIAN_EMAIL;
  const token = process.env.BITBUCKET_TOKEN ?? process.env.ATLASSIAN_API_TOKEN;
  if (!workspace || !email || !token) {
    console.error(
      'Set BITBUCKET_WORKSPACE, ATLASSIAN_EMAIL (or BITBUCKET_EMAIL), and BITBUCKET_TOKEN (or Bitbucket-scoped ATLASSIAN_API_TOKEN).',
    );
    process.exit(1);
  }
  const base = `https://api.bitbucket.org/2.0/repositories/${workspace}/${repo}`;
  const auth = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
  return { workspace, repo, base, auth };
}

async function bbFetch(base, auth, path, init = {}) {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { Authorization: auth, ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let json = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = {};
    }
  }
  return { ok: res.ok, status: res.status, text, json };
}

async function ensureRepo(base, auth, workspace, repo) {
  const check = await bbFetch(base, auth, '');
  if (check.ok) return;
  if (check.status !== 404) {
    throw new Error(`Bitbucket repo check failed (${check.status}): ${check.text.slice(0, 300)}`);
  }
  console.log(`Creating Bitbucket repository ${workspace}/${repo}...`);
  const create = await bbFetch(base, auth, '', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scm: 'git', is_private: true }),
  });
  if (!create.ok) throw new Error(`Create repo failed (${create.status}): ${create.text.slice(0, 300)}`);
}

async function commitFiles(base, auth, { branch, parents, message, files }) {
  const form = new FormData();
  form.set('branch', branch);
  form.set('message', message);
  if (parents) form.set('parents', parents);
  for (const [path, content] of Object.entries(files)) {
    form.set(path, new Blob([content], { type: 'text/plain' }), path.split('/').pop());
  }
  const res = await fetch(`${base}/src`, {
    method: 'POST',
    headers: { Authorization: auth },
    body: form,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Commit to ${branch} failed (${res.status}): ${text.slice(0, 300)}`);
}

export async function seedBitbucket(demoRepoDir = join(process.cwd(), 'demo-repo')) {
  const { workspace, repo, base, auth } = getBitbucketConfig();
  await ensureRepo(base, auth, workspace, repo);

  const mainBranchRes = await bbFetch(base, auth, '/refs/branches/main');
  let mainHash = mainBranchRes.ok ? mainBranchRes.json.target?.hash : undefined;

  if (!mainHash) {
    const baseFiles = [
      'README.md',
      'docs/decisions/0001-postgresql-system-of-record.md',
      'docs/decisions/0004-billing-ledger-events.md',
      'services/billing/invoicePublisher.ts',
      'services/ledger/consumer.ts',
    ];
    const entries = {};
    for (const rel of baseFiles) {
      entries[rel] = await readFile(join(demoRepoDir, rel), 'utf8');
    }
    await commitFiles(base, auth, {
      branch: 'main',
      message: 'Initial Lumen Pay services and ADRs',
      files: entries,
    });
    const refreshed = await bbFetch(base, auth, '/refs/branches/main');
    mainHash = refreshed.json.target?.hash;
    console.log('+ main: seeded base demo-repo files');
  } else {
    console.log('= main branch exists');
  }

  const openPrs = await bbFetch(base, auth, '/pullrequests?state=OPEN&pagelen=50');
  const existingTitles = new Set((openPrs.json.values ?? []).map((p) => p.title));

  for (const pr of pullRequests) {
    if (existingTitles.has(pr.title)) {
      console.log(`= PR exists: ${pr.title}`);
      continue;
    }
    await commitFiles(base, auth, {
      branch: pr.branch,
      parents: mainHash,
      message: pr.title,
      files: pr.files,
    });
    const created = await bbFetch(base, auth, '/pullrequests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: pr.title,
        description: pr.description,
        source: { branch: { name: pr.branch } },
        destination: { branch: { name: 'main' } },
      }),
    });
    if (!created.ok)
      throw new Error(`Create PR "${pr.title}" failed (${created.status}): ${created.text.slice(0, 300)}`);
    console.log(`+ PR #${created.json.id}: ${pr.title}   [expect ${pr.expect}]`);
  }
}
