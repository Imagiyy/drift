import { sql, type UpdateQueryResponse } from '@forge/sql';
import { randomUUID } from 'node:crypto';
import { ensureSchema } from './schema';

export interface PageRow {
  page_id: string;
  title: string;
  space_key: string;
  version: number;
  content_hash: string;
  url: string;
  owner_account_id: string;
  decision_count: number;
  indexed_at: string;
}

export interface DecisionRow {
  id: string;
  page_id: string;
  statement: string;
  rationale: string;
  scope: string;
  tags: string;
  source_quote: string;
  confidence: number;
}

export interface DecisionWithSource extends DecisionRow {
  page_title: string;
  page_url: string;
  owner_account_id: string;
}

export interface FindingRow {
  id: string;
  target_type: 'jira' | 'change';
  target_id: string;
  decision_id: string;
  decision_statement: string;
  verdict: 'conflict' | 'risk';
  explanation: string;
  suggestion: string;
  confidence: number;
  status: 'open' | 'dismissed' | 'resolved';
  resolved_by: string;
  created_at: string;
}

/** MySQL DATETIME literal in UTC. */
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

export async function getPage(pageId: string): Promise<PageRow | undefined> {
  await ensureSchema();
  const r = await sql.prepare<PageRow>('SELECT * FROM pages WHERE page_id = ?').bindParams(pageId).execute();
  return r.rows[0];
}

export interface NewDecision {
  statement: string;
  rationale: string;
  scope: string;
  tags: string[];
  source_quote: string;
  confidence: number;
}

/**
 * Replace everything we know about a page. Forge SQL has no multi-statement
 * transactions, so order matters: delete-then-insert decisions, then upsert the
 * page row last (its content_hash is what makes re-indexing skip). If we crash
 * midway, the hash is stale and the next event re-indexes cleanly.
 */
export async function replacePageDecisions(
  page: Omit<PageRow, 'indexed_at' | 'decision_count'>,
  decisions: NewDecision[],
): Promise<void> {
  await ensureSchema();
  await sql.prepare('DELETE FROM decisions WHERE page_id = ?').bindParams(page.page_id).execute();
  const ts = now();
  for (const d of decisions) {
    await sql
      .prepare(
        `INSERT INTO decisions (id, page_id, statement, rationale, scope, tags, source_quote, confidence, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bindParams(
        randomUUID(),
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
}

export async function deletePage(pageId: string): Promise<void> {
  await ensureSchema();
  await sql.prepare('DELETE FROM decisions WHERE page_id = ?').bindParams(pageId).execute();
  await sql.prepare('DELETE FROM pages WHERE page_id = ?').bindParams(pageId).execute();
}

const DECISION_WITH_SOURCE = `
  SELECT d.*, p.title AS page_title, p.url AS page_url, p.owner_account_id AS owner_account_id
  FROM decisions d JOIN pages p ON p.page_id = d.page_id`;

/** All decisions; a decision log is small enough to rank in memory (see lib/rank.ts). */
export async function listDecisions(limit = 2000): Promise<DecisionWithSource[]> {
  await ensureSchema();
  const r = await sql
    .prepare<DecisionWithSource>(`${DECISION_WITH_SOURCE} ORDER BY d.created_at DESC LIMIT ?`)
    .bindParams(limit)
    .execute();
  return r.rows;
}

export async function stats(): Promise<{ pages: number; decisions: number; openFindings: number }> {
  await ensureSchema();
  const [p, d, f] = await Promise.all([
    sql.executeRaw<{ n: number }>('SELECT COUNT(*) AS n FROM pages'),
    sql.executeRaw<{ n: number }>('SELECT COUNT(*) AS n FROM decisions'),
    sql.executeRaw<{ n: number }>("SELECT COUNT(*) AS n FROM findings WHERE status = 'open'"),
  ]);
  return { pages: Number(p.rows[0]?.n ?? 0), decisions: Number(d.rows[0]?.n ?? 0), openFindings: Number(f.rows[0]?.n ?? 0) };
}

/** Decision ids already reported (or dismissed) for a target, so we never nag twice. */
export async function reportedDecisionIds(targetType: string, targetId: string): Promise<Set<string>> {
  await ensureSchema();
  const r = await sql
    .prepare<{ decision_id: string }>('SELECT decision_id FROM findings WHERE target_type = ? AND target_id = ?')
    .bindParams(targetType, targetId)
    .execute();
  return new Set(r.rows.map((x) => x.decision_id));
}

/** Decisions humans dismissed often are likely being misapplied; used to demote them. */
export async function dismissalCounts(): Promise<Map<string, number>> {
  await ensureSchema();
  const r = await sql.executeRaw<{ decision_id: string; n: number }>(
    "SELECT decision_id, COUNT(*) AS n FROM findings WHERE status = 'dismissed' GROUP BY decision_id",
  );
  return new Map(r.rows.map((x) => [x.decision_id, Number(x.n)]));
}

export async function insertFinding(
  f: Omit<FindingRow, 'id' | 'status' | 'resolved_by' | 'created_at'>,
): Promise<string> {
  await ensureSchema();
  const id = randomUUID();
  await sql
    .prepare(
      `INSERT INTO findings (id, target_type, target_id, decision_id, decision_statement, verdict, explanation, suggestion, confidence, status, resolved_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', '', ?)`,
    )
    .bindParams(
      id,
      f.target_type,
      f.target_id,
      f.decision_id,
      f.decision_statement,
      f.verdict,
      f.explanation,
      f.suggestion,
      f.confidence,
      now(),
    )
    .execute();
  return id;
}

export async function listFindings(targetType: string, targetId: string): Promise<FindingRow[]> {
  await ensureSchema();
  const r = await sql
    .prepare<FindingRow>('SELECT * FROM findings WHERE target_type = ? AND target_id = ? ORDER BY created_at DESC')
    .bindParams(targetType, targetId)
    .execute();
  return r.rows;
}

export async function setFindingStatus(
  id: string,
  status: 'dismissed' | 'resolved',
  accountId: string,
): Promise<boolean> {
  await ensureSchema();
  const r = await sql
    .prepare<UpdateQueryResponse>('UPDATE findings SET status = ?, resolved_by = ? WHERE id = ?')
    .bindParams(status, accountId, id)
    .execute();
  return r.rows.affectedRows > 0;
}
