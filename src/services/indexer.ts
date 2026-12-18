import { getPage as fetchPage } from '../atlassian/confluence';
import { CONFIG } from '../config';
import * as repo from '../db/repo';
import { chunkStorage, chunkText } from '../lib/chunk';
import { hash, normalizeStatementKey, quoteAppearsIn, storageToText } from '../lib/text';
import { errMessage, log } from '../lib/log';
import { completeJson } from '../llm/client';
import { EXTRACT_SYSTEM, extractUser } from '../llm/prompts';
import { ExtractedDecision, ExtractionResult, parseEach } from '../llm/schemas';
import { getSettings } from './settings';
import { syncPageByline } from './staleness';
import { detectAndMarkSupersessions } from './supersession';
import type { DecisionSourceKind, IndexOutcome } from '../types/decision';
import type { Settings } from '../types/settings';

export type { IndexOutcome };

/**
 * Keep only decisions that are confident enough and whose quote really exists
 * in the page. Deduplicates by normalised statement.
 */
export function vetDecisions(
  raw: unknown[],
  pageText: string,
  minConfidence: number = CONFIG.minDecisionConfidence,
): { kept: ExtractedDecision[]; rejected: number } {
  const { ok, rejected } = parseEach(raw, ExtractedDecision);
  const seen = new Set<string>();
  const kept: ExtractedDecision[] = [];
  let dropped = rejected;
  for (const d of ok) {
    const key = normalizeStatementKey(d.statement);
    if (d.confidence < minConfidence || !quoteAppearsIn(d.source_quote, pageText) || seen.has(key)) {
      dropped++;
      continue;
    }
    seen.add(key);
    kept.push(d);
  }
  return { kept, rejected: dropped };
}

/**
 * Shared indexing pipeline for Confluence pages and repository ADRs:
 * skips unchanged content hashes, extracts & grounds verbatim decisions, and upserts.
 */
export async function indexDocument(input: {
  pageId: string;
  title: string;
  spaceKey: string;
  version: number;
  url: string;
  ownerId: string;
  plainText: string;
  chunkInput: string;
  sourceKind?: DecisionSourceKind;
  detectSupersession?: boolean;
  clearStale?: boolean;
  force?: boolean;
  settings?: Settings;
}): Promise<IndexOutcome> {
  const settings = input.settings ?? (await getSettings());
  const contentHash = hash(`${input.title}\n${input.plainText}`);
  const existing = await repo.getPage(input.pageId);
  if (existing?.content_hash === contentHash && !input.clearStale && !input.force) return { status: 'unchanged' };

  const meta = {
    page_id: input.pageId,
    title: input.title,
    space_key: input.spaceKey,
    version: input.version,
    content_hash: contentHash,
    url: input.url,
    owner_account_id: input.ownerId,
    source_kind: input.sourceKind ?? ('confluence' as const),
  };

  if (input.plainText.length < 80) {
    await repo.replacePageDecisions(meta, [], { clearAllStale: input.clearStale });
    if ((input.sourceKind ?? 'confluence') === 'confluence') {
      await syncPageByline(input.pageId);
    }
    return { status: 'empty' };
  }

  const chunks =
    (input.sourceKind ?? 'confluence') === 'repo'
      ? chunkText(input.chunkInput, CONFIG.maxPageChars)
      : chunkStorage(input.chunkInput, CONFIG.maxPageChars);
  const rawDecisions: unknown[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i]!;
    const label = chunks.length > 1 ? `${input.title} (part ${i + 1}/${chunks.length})` : input.title;
    const out = ExtractionResult.parse(
      await completeJson(settings.extractModel, EXTRACT_SYSTEM, extractUser(label, chunk)),
    );
    rawDecisions.push(...out.decisions);
  }
  const { kept, rejected } = vetDecisions(rawDecisions, input.plainText, settings.minDecisionConfidence);
  const newIds = await repo.replacePageDecisions(meta, kept, { clearAllStale: input.clearStale });
  if (input.detectSupersession !== false) {
    try {
      await detectAndMarkSupersessions(
        input.pageId,
        kept.map((d, i) => ({
          id: newIds[i]!,
          statement: d.statement,
          scope: d.scope,
          rationale: d.rationale,
        })),
      );
    } catch (e) {
      // Indexing already persisted the page and decisions; don't fail the whole consumer on supersession.
      log.warn('supersession.failed', { pageId: input.pageId, error: errMessage(e) });
    }
  }
  log.info('index.page', {
    pageId: input.pageId,
    title: input.title,
    chunks: chunks.length,
    decisions: kept.length,
    rejected,
  });
  if ((input.sourceKind ?? 'confluence') === 'confluence') {
    await syncPageByline(input.pageId);
  }
  return { status: 'indexed', decisions: kept.length, rejected };
}

export async function indexPage(
  pageId: string,
  opts: { clearStale?: boolean; force?: boolean } = {},
): Promise<IndexOutcome> {
  const page = await fetchPage(pageId);
  if (!page) {
    await repo.deletePage(pageId);
    return { status: 'removed' };
  }

  const settings = await getSettings();
  if (settings.watchedSpaces.length > 0 && !settings.watchedSpaces.includes(page.spaceKey)) {
    log.info('index.page.skipped_space', { pageId, spaceKey: page.spaceKey });
    return { status: 'unchanged' };
  }

  const text = storageToText(page.storage);
  return indexDocument({
    pageId: page.id,
    title: page.title,
    spaceKey: page.spaceKey,
    version: page.version,
    url: page.url,
    ownerId: page.ownerId,
    plainText: text,
    chunkInput: page.storage,
    sourceKind: 'confluence',
    detectSupersession: true,
    clearStale: opts.clearStale,
    force: opts.force,
    settings,
  });
}
