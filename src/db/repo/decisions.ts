import { sql } from '@forge/sql';
import { createHash } from 'node:crypto';
import { normalizeStatementKey } from '../../lib/text';
import { mysqlNow } from '../../lib/time';
import type { DecisionRow, DecisionSourceKind, DecisionWithSource, NewDecision, PageRow } from '../../types/decision';
import { ensureSchema } from '../schema';

export type { DecisionRow, DecisionWithSource, NewDecision };

/**
 * Derive a stable deterministic decision ID from page + verbatim `source_quote`
 * (or normalised statement fallback) so LLM rewording on re-extraction keeps
 * the same decision ID across edits.
 */
export function decisionIdFor(pageId: string, sourceQuoteOrStatement: string): string {
  return createHash('sha256')
    .update(`decision\0${pageId}\0${normalizeStatementKey(sourceQuoteOrStatement)}`)
    .digest('hex')
    .slice(0, 32);
}

/**
 * Upsert decisions for a page using deterministic IDs so edits to unrelated
 * sections preserve decision IDs, dismissal learning, finding links, and
 * `superseded` status. Prunes only decisions removed from the page, and
 * upserts the page row last so a crash midway leaves `content_hash` stale.
 */
export async function replacePageDecisions(
  page: Omit<PageRow, 'indexed_at' | 'decision_count'> & { source_kind?: DecisionSourceKind },
  decisions: NewDecision[],
  opts: { clearAllStale?: boolean } = {},
): Promise<string[]> {
  await ensureSchema();
  const ts = mysqlNow();
  const insertedIds: string[] = [];
  const seen = new Set<string>();
  const defaultSourceKind = page.source_kind ?? 'confluence';

  for (const d of decisions) {
    const keySource = d.source_quote || d.statement;
    let id = decisionIdFor(page.page_id, keySource);
    if (seen.has(id)) {
      let n = 2;
      while (seen.has(decisionIdFor(page.page_id, `${keySource}#${n}`))) n++;
      id = decisionIdFor(page.page_id, `${keySource}#${n}`);
    }
    seen.add(id);
    insertedIds.push(id);
    await sql
      .prepare(
        `INSERT INTO decisions (id, page_id, statement, rationale, scope, tags, source_quote, confidence, status, source_kind, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
         ON DUPLICATE KEY UPDATE
           statement = VALUES(statement),
           rationale = VALUES(rationale),
           scope = VALUES(scope),
           tags = VALUES(tags),
           source_quote = VALUES(source_quote),
           confidence = VALUES(confidence),
           source_kind = VALUES(source_kind)`,
      )
      .bindParams(
        id,
        page.page_id,
        d.statement,
        d.rationale,
        d.scope.slice(0, 255),
        d.tags.join(',').slice(0, 512),
        d.source_quote,
        d.confidence,
        d.source_kind ?? defaultSourceKind,
        ts,
      )
      .execute();
  }

  // Only clear preserved-quote staleness flags when explicitly requested (e.g. byline mark reviewed).
  // Edited decision sentences produce new source_quote hashes and naturally replace stale rows as active.
  if (opts.clearAllStale) {
    await sql
      .prepare(
        "UPDATE decisions SET status = 'active', stale_reason = NULL, stale_since = NULL WHERE page_id = ? AND status = 'possibly_stale'",
      )
      .bindParams(page.page_id)
      .execute();
  }

  const existingIdsRes = await sql
    .prepare<{ id: string }>('SELECT id FROM decisions WHERE page_id = ?')
    .bindParams(page.page_id)
    .execute();
  const keptSet = new Set(insertedIds);
  const removedIds = existingIdsRes.rows.map((r) => r.id).filter((id) => id && !keptSet.has(id));
  if (removedIds.length > 0) {
    const rmPlaceholders = removedIds.map(() => '?').join(', ');
    await sql
      .prepare(
        `UPDATE findings SET status = 'resolved', resolved_by = 'decision-removed' WHERE status = 'open' AND decision_id IN (${rmPlaceholders})`,
      )
      .bindParams(...removedIds)
      .execute();
  }

  if (insertedIds.length === 0) {
    await sql.prepare('DELETE FROM decisions WHERE page_id = ?').bindParams(page.page_id).execute();
  } else {
    const placeholders = insertedIds.map(() => '?').join(', ');
    await sql
      .prepare(`DELETE FROM decisions WHERE page_id = ? AND id NOT IN (${placeholders})`)
      .bindParams(page.page_id, ...insertedIds)
      .execute();
  }

  await sql
    .prepare(
      `INSERT INTO pages (page_id, title, space_key, version, content_hash, url, owner_account_id, decision_count, indexed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE title = VALUES(title), space_key = VALUES(space_key), version = VALUES(version),
         content_hash = VALUES(content_hash), url = VALUES(url), owner_account_id = VALUES(owner_account_id),
         decision_count = VALUES(decision_count), indexed_at = VALUES(indexed_at)`,
    )
    .bindParams(
      page.page_id,
      page.title.slice(0, 512),
      page.space_key,
      page.version,
      page.content_hash,
      page.url,
      page.owner_account_id,
      insertedIds.length,
      ts,
    )
    .execute();

  return insertedIds;
}

const DECISION_WITH_SOURCE = `
  SELECT d.*, p.title AS page_title, p.url AS page_url, p.space_key AS space_key,
    p.owner_account_id AS owner_account_id, p.team_id AS team_id, p.owner_team_name AS owner_team_name
  FROM decisions d JOIN pages p ON p.page_id = d.page_id`;

/** Active (and optionally superseded) decisions; small enough to rank in memory (see lib/rank.ts). */
export async function listDecisions(limit = 2000, includeSuperseded = false): Promise<DecisionWithSource[]> {
  await ensureSchema();
  const where = includeSuperseded ? '' : " WHERE d.status != 'superseded'";
  const safeLimit = Math.max(1, Math.min(5000, Math.trunc(Number(limit) || 2000)));
  const r = await sql
    .prepare<DecisionWithSource>(`${DECISION_WITH_SOURCE}${where} ORDER BY d.created_at DESC LIMIT ${safeLimit}`)
    .execute();
  return r.rows;
}

export async function listPageDecisions(pageId: string, includeSuperseded = true): Promise<DecisionWithSource[]> {
  await ensureSchema();
  const extra = includeSuperseded ? '' : " AND d.status != 'superseded'";
  const r = await sql
    .prepare<DecisionWithSource>(`${DECISION_WITH_SOURCE} WHERE d.page_id = ?${extra} ORDER BY d.created_at DESC`)
    .bindParams(pageId)
    .execute();
  return r.rows;
}

export async function markDecisionsStale(
  updates: Array<{ decisionId: string; reason: string }>,
  staleSince = mysqlNow(),
): Promise<number> {
  if (updates.length === 0) return 0;
  await ensureSchema();
  let updated = 0;
  for (const u of updates) {
    const r = await sql
      .prepare(
        "UPDATE decisions SET status = 'possibly_stale', stale_reason = ?, stale_since = ? WHERE id = ? AND status != 'superseded'",
      )
      .bindParams(u.reason.slice(0, 1000), staleSince, u.decisionId)
      .execute();
    if ((r.rows as { affectedRows?: number } | undefined)?.affectedRows) updated++;
  }
  return updated;
}

export async function listStaleDecisions(limit = 100): Promise<DecisionWithSource[]> {
  await ensureSchema();
  const safeLimit = Math.max(1, Math.min(500, Math.trunc(Number(limit) || 100)));
  const r = await sql
    .prepare<DecisionWithSource>(
      `${DECISION_WITH_SOURCE} WHERE d.status = 'possibly_stale' ORDER BY d.stale_since DESC LIMIT ${safeLimit}`,
    )
    .execute();
  return r.rows;
}

export async function markDecisionsSuperseded(
  updates: Array<{ oldDecisionId: string; supersededById: string }>,
): Promise<number> {
  if (updates.length === 0) return 0;
  await ensureSchema();
  for (const u of updates) {
    await sql
      .prepare("UPDATE decisions SET status = 'superseded', superseded_by = ? WHERE id = ?")
      .bindParams(u.supersededById, u.oldDecisionId)
      .execute();
  }
  return updates.length;
}
