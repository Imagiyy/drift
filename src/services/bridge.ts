import { z } from 'zod';
import { type AdrDirName, getAdrFile, listAdrFiles } from '../atlassian/bitbucket';
import * as repo from '../db/repo';
import { errMessage, log } from '../lib/log';
import { hash } from '../lib/text';
import type { DecisionWithSource } from '../types/decision';
import { indexDocument } from './indexer';
import { getSettings } from './settings';

const MAX_REPO_ADR_FILES = 20;
const ADR_DIRS: AdrDirName[] = ['decisions', 'adr'];

function adrTitleFromMarkdown(fileName: string, markdown: string): string {
  const heading = /^#\s+(.+)$/m.exec(markdown);
  return heading?.[1]?.trim() || fileName.replace(/\.md$/i, '');
}

/**
 * Option D (in-repo ADRs): fetch `docs/decisions/*.md` and `docs/adr/*.md` from
 * Bitbucket at `ref` and index any changed files into Forge SQL (`source_kind='repo'`).
 */
export async function indexRepoAdrs(opts: {
  workspace: string;
  repoSlug: string;
  ref: string;
  repoWebUrl?: string;
}): Promise<{ indexed: number; unchanged: number }> {
  let indexed = 0;
  let unchanged = 0;
  let budget = MAX_REPO_ADR_FILES;
  const settings = await getSettings();

  for (const dir of ADR_DIRS) {
    if (budget <= 0) break;
    const entries = await listAdrFiles(opts.workspace, opts.repoSlug, opts.ref, dir);
    for (const entry of entries.slice(0, budget)) {
      budget--;
      const fileName = entry.path.split('/').pop() ?? entry.path;
      const markdown = await getAdrFile(opts.workspace, opts.repoSlug, opts.ref, dir, fileName);
      if (!markdown) continue;
      const pageId = `repo:${hash(`${opts.workspace}/${opts.repoSlug}/${entry.path}`)}`;
      const url = opts.repoWebUrl
        ? `${opts.repoWebUrl.replace(/\/$/, '')}/src/${encodeURIComponent(opts.ref)}/${entry.path}`
        : '';
      const outcome = await indexDocument({
        pageId,
        title: adrTitleFromMarkdown(fileName, markdown),
        spaceKey: `${opts.workspace}/${opts.repoSlug}`,
        version: 1,
        url,
        ownerId: '',
        plainText: markdown,
        chunkInput: markdown,
        sourceKind: 'repo',
        detectSupersession: false,
        settings,
      });
      if (outcome.status === 'unchanged') unchanged++;
      else indexed++;
    }
  }

  return { indexed, unchanged };
}

/**
 * Resolve decisions for a Bitbucket PR check: reads Forge SQL (synced Confluence
 * or cached repo decisions) and refreshes in-repo ADRs strictly from the PR
 * destination branch (never the unmerged source branch, preventing rule tampering).
 */
export async function resolveDecisionsForPullRequest(opts: {
  workspace: string;
  repoSlug: string;
  destinationBranch: string;
  repoWebUrl?: string;
}): Promise<{ decisions: DecisionWithSource[]; decisionsSource: 'sql' | 'repo' | 'merged' }> {
  const before = await repo.listDecisions();
  let repoStats = { indexed: 0, unchanged: 0 };
  const ref = opts.destinationBranch.trim() || 'main';
  try {
    repoStats = await indexRepoAdrs({
      workspace: opts.workspace,
      repoSlug: opts.repoSlug,
      ref,
      repoWebUrl: opts.repoWebUrl,
    });
  } catch (e) {
    log.warn('bridge.repo_adr.skipped', {
      workspace: opts.workspace,
      repoSlug: opts.repoSlug,
      error: errMessage(e),
    });
  }

  const decisions = repoStats.indexed > 0 ? await repo.listDecisions() : before;
  const hasConfluence = decisions.some((d) => (d.source_kind ?? 'confluence') === 'confluence');
  const hasRepo = decisions.some((d) => d.source_kind === 'repo');
  const decisionsSource: 'sql' | 'repo' | 'merged' = hasConfluence && hasRepo ? 'merged' : hasRepo ? 'repo' : 'sql';

  return { decisions, decisionsSource };
}

export const BridgeSyncPayload = z.object({
  pages: z
    .array(
      z.object({
        pageId: z.string().min(1).max(64),
        title: z.string().min(1).max(512),
        spaceKey: z.string().max(255).default(''),
        version: z.number().int().nonnegative().default(1),
        contentHash: z.string().max(16).optional(),
        url: z
          .string()
          .max(1024)
          .refine((u) => !u || /^https?:\/\//i.test(u), 'URL must use http(s)')
          .default(''),
        ownerAccountId: z.string().max(128).default(''),
        decisions: z
          .array(
            z.object({
              statement: z.string().min(5).max(500),
              rationale: z.string().max(1000).default(''),
              scope: z.string().max(255).default(''),
              tags: z.array(z.string().max(40)).max(15).default([]),
              source_quote: z.string().min(5).max(1500),
              confidence: z.number().min(0).max(1),
            }),
          )
          .max(50),
      }),
    )
    .max(100),
});

export async function applyDecisionSnapshotSync(
  raw: unknown,
): Promise<{ syncedPages: number; syncedDecisions: number }> {
  const parsed = BridgeSyncPayload.parse(raw);
  let syncedDecisions = 0;
  for (const page of parsed.pages) {
    const ids = await repo.replacePageDecisions(
      {
        page_id: page.pageId,
        title: page.title,
        space_key: page.spaceKey,
        version: page.version,
        content_hash: page.contentHash ?? hash(JSON.stringify(page.decisions)),
        url: page.url,
        owner_account_id: page.ownerAccountId,
        source_kind: 'confluence',
      },
      page.decisions,
    );
    syncedDecisions += ids.length;
  }
  log.info('bridge.snapshot.synced', { syncedPages: parsed.pages.length, syncedDecisions });
  return { syncedPages: parsed.pages.length, syncedDecisions };
}
