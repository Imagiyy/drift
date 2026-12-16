import { sql } from '@forge/sql';
import { randomUUID } from 'node:crypto';
import { ensureSchema } from '../schema';
import type { DecisionRow, DecisionWithSource, NewDecision, PageRow } from '../../types/decision';

export type { DecisionRow, DecisionWithSource, NewDecision };

/** MySQL DATETIME literal in UTC. */
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/**
 * Replace everything we know about a page. Forge SQL has no multi-statement
 * transactions, so order matters: delete-then-insert decisions, then upsert the
 * page row last (its content_hash is what makes re-indexing skip). If we crash
 * midway, the hash is stale and the next event re-indexes cleanly.
 */
export async function replacePageDecisions(
  page: Omit<PageRow, 'indexed_at' | 'decision_count'>,
  decisions: NewDecision[],
): Promise<string[]> {
  await ensureSchema();
  await sql.prepare('DELETE FROM decisions WHERE page_id = ?').bindParams(page.page_id).execute();
  const ts = now();
  const insertedIds: string[] = [];
  for (const d of decisions) {
    const id = randomUUID();
    insertedIds.push(id);
    await sql
      .prepare(
        `INSERT INTO decisions (id, page_id, statement, rationale, scope, tags, source_quote, confidence, status, source_kind, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', 'confluence', ?)`,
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
        ts,
      )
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
      decisions.length,
      ts,
    )
    .execute();
  return insertedIds;
}

const DECISION_WITH_SOURCE = `
  SELECT d.*, p.title AS page_title, p.url AS page_url, p.owner_account_id AS owner_account_id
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
