import { getPage as fetchPage } from '../atlassian/confluence';
import { CONFIG } from '../config';
import * as repo from '../db/repo';
import { chunkStorage } from '../lib/chunk';
import { hash, normalizeStatementKey, quoteAppearsIn, storageToText } from '../lib/text';
import { errMessage, log } from '../lib/log';
import { completeJson } from '../llm/client';
import { EXTRACT_SYSTEM, extractUser } from '../llm/prompts';
import { ExtractedDecision, ExtractionResult, parseEach } from '../llm/schemas';
import { getSettings } from './settings';
import { detectAndMarkSupersessions } from './supersession';
import type { IndexOutcome } from '../types/decision';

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

export async function indexPage(pageId: string): Promise<IndexOutcome> {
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
  const contentHash = hash(`${page.title}\n${text}`);
  const existing = await repo.getPage(pageId);
  if (existing?.content_hash === contentHash) return { status: 'unchanged' };

  const meta = {
    page_id: page.id,
    title: page.title,
    space_key: page.spaceKey,
    version: page.version,
    content_hash: contentHash,
    url: page.url,
    owner_account_id: page.ownerId,
  };

  if (text.length < 80) {
    await repo.replacePageDecisions(meta, []);
    return { status: 'empty' };
  }

  const chunks = chunkStorage(page.storage, CONFIG.maxPageChars);
  const rawDecisions: unknown[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i]!;
    const label = chunks.length > 1 ? `${page.title} (part ${i + 1}/${chunks.length})` : page.title;
    const out = ExtractionResult.parse(
      await completeJson(settings.extractModel, EXTRACT_SYSTEM, extractUser(label, chunk)),
    );
    rawDecisions.push(...out.decisions);
  }
  const { kept, rejected } = vetDecisions(rawDecisions, text, settings.minDecisionConfidence);
  const newIds = await repo.replacePageDecisions(meta, kept);
  try {
    await detectAndMarkSupersessions(
      pageId,
      kept.map((d, i) => ({
        id: newIds[i]!,
        statement: d.statement,
        scope: d.scope,
        rationale: d.rationale,
      })),
    );
  } catch (e) {
    // Indexing already persisted the page and decisions; don't fail the whole consumer on supersession.
    log.warn('supersession.failed', { pageId, error: errMessage(e) });
  }
  log.info('index.page', { pageId, title: page.title, chunks: chunks.length, decisions: kept.length, rejected });
  return { status: 'indexed', decisions: kept.length, rejected };
}
