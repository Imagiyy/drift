import { sql, type UpdateQueryResponse } from '@forge/sql';
import { createHash, randomUUID } from 'node:crypto';
import { mysqlNow } from '../../lib/time';
import type { FindingRow, TargetType } from '../../types/finding';
import { ensureSchema } from '../schema';

export type { FindingRow };

export function findingIdFor(targetType: TargetType, targetId: string, decisionId: string): string {
  return createHash('sha256').update(`finding\0${targetType}\0${targetId}\0${decisionId}`).digest('hex').slice(0, 32);
}

export async function stats(): Promise<{ pages: number; decisions: number; openFindings: number }> {
  await ensureSchema();
  const [p, d, f] = await Promise.all([
    sql.executeRaw<{ n: number }>('SELECT COUNT(*) AS n FROM pages'),
    sql.executeRaw<{ n: number }>("SELECT COUNT(*) AS n FROM decisions WHERE status != 'superseded'"),
    sql.executeRaw<{ n: number }>("SELECT COUNT(*) AS n FROM findings WHERE status = 'open'"),
  ]);
  return {
    pages: Number(p.rows[0]?.n ?? 0),
    decisions: Number(d.rows[0]?.n ?? 0),
    openFindings: Number(f.rows[0]?.n ?? 0),
  };
}

export interface DashboardMetrics {
  pages: number;
  activeDecisions: number;
  staleDecisions: number;
  supersededDecisions: number;
  openFindings: number;
  openConflicts: number;
  dismissedFindings: number;
  resolvedFindings: number;
  totalFindings: number;
  dismissalRate: number;
  findingsByDecision: Record<string, { open: number; openConflicts: number; dismissed: number; resolved: number }>;
}

export async function dashboardMetrics(): Promise<DashboardMetrics> {
  await ensureSchema();
  const [p, dStatuses, fStatuses, fByDec] = await Promise.all([
    sql.executeRaw<{ n: number }>('SELECT COUNT(*) AS n FROM pages'),
    sql.executeRaw<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM decisions GROUP BY status'),
    sql.executeRaw<{ status: string; verdict: string; n: number }>(
      'SELECT status, verdict, COUNT(*) AS n FROM findings GROUP BY status, verdict',
    ),
    sql.executeRaw<{ decision_id: string; status: string; verdict?: string; n: number }>(
      'SELECT decision_id, status, verdict, COUNT(*) AS n FROM findings GROUP BY decision_id, status, verdict',
    ),
  ]);

  let activeDecisions = 0;
  let staleDecisions = 0;
  let supersededDecisions = 0;
  for (const row of dStatuses.rows) {
    const n = Number(row.n ?? 0);
    if (row.status === 'possibly_stale') staleDecisions += n;
    else if (row.status === 'superseded') supersededDecisions += n;
    else activeDecisions += n;
  }

  let openFindings = 0;
  let openConflicts = 0;
  let dismissedFindings = 0;
  let resolvedFindings = 0;
  for (const row of fStatuses.rows) {
    const n = Number(row.n ?? 0);
    if (row.status === 'open') {
      openFindings += n;
      if (row.verdict === 'conflict') openConflicts += n;
    } else if (row.status === 'dismissed') {
      dismissedFindings += n;
    } else if (row.status === 'resolved') {
      resolvedFindings += n;
    }
  }

  const findingsByDecision: Record<
    string,
    { open: number; openConflicts: number; dismissed: number; resolved: number }
  > = {};
  for (const row of fByDec.rows) {
    const n = Number(row.n ?? 0);
    const cur = findingsByDecision[row.decision_id] ?? { open: 0, openConflicts: 0, dismissed: 0, resolved: 0 };
    if (row.status === 'dismissed') cur.dismissed += n;
    else if (row.status === 'resolved') cur.resolved += n;
    else {
      cur.open += n;
      if (row.verdict === 'conflict') cur.openConflicts += n;
    }
    findingsByDecision[row.decision_id] = cur;
  }

  const totalFindings = openFindings + dismissedFindings + resolvedFindings;
  const dismissalRate = totalFindings > 0 ? Number((dismissedFindings / totalFindings).toFixed(3)) : 0;

  return {
    pages: Number(p.rows[0]?.n ?? 0),
    activeDecisions,
    staleDecisions,
    supersededDecisions,
    openFindings,
    openConflicts,
    dismissedFindings,
    resolvedFindings,
    totalFindings,
    dismissalRate,
    findingsByDecision,
  };
}

/**
 * Decision ids already reported (or manually dismissed/resolved) for a target, so we
 * never nag twice. Auto-resolved findings (`resolved_by = 'auto-recheck'`) are excluded
 * so re-introduced violations can be flagged again.
 */
export async function reportedDecisionIds(targetType: string, targetId: string): Promise<Set<string>> {
  await ensureSchema();
  const r = await sql
    .prepare<{ decision_id: string }>(
      "SELECT decision_id FROM findings WHERE target_type = ? AND target_id = ? AND NOT (status = 'resolved' AND resolved_by IN ('auto-recheck', 'decision-removed'))",
    )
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
  f: Omit<FindingRow, 'id' | 'status' | 'resolved_by' | 'created_at' | 'context'> & {
    id?: string;
    context?: string | null;
  },
): Promise<string> {
  await ensureSchema();
  const id = f.id ?? randomUUID();
  await sql
    .prepare(
      `INSERT INTO findings (id, target_type, target_id, decision_id, decision_statement, verdict, explanation, suggestion, confidence, status, resolved_by, context, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', '', ?, ?)`,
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
      f.context ?? null,
      mysqlNow(),
    )
    .execute();
  return id;
}

/**
 * Atomically claim a finding slot using its deterministic `(target_type, target_id, decision_id)`
 * primary key. Returns `true` only for the first worker that claims it.
 */
export async function claimFinding(
  f: Omit<FindingRow, 'id' | 'status' | 'resolved_by' | 'created_at' | 'context'> & {
    context?: string | null;
  },
): Promise<{ id: string; claimed: boolean }> {
  await ensureSchema();
  const id = findingIdFor(f.target_type, f.target_id, f.decision_id);
  const ts = mysqlNow();
  const r = await sql
    .prepare<UpdateQueryResponse>(
      `INSERT IGNORE INTO findings (id, target_type, target_id, decision_id, decision_statement, verdict, explanation, suggestion, confidence, status, resolved_by, context, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', '', ?, ?)`,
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
      f.context ?? null,
      ts,
    )
    .execute();
  if ((r.rows?.affectedRows ?? 0) > 0) return { id, claimed: true };

  // Re-open if the prior finding was previously auto-resolved when a violation was temporarily removed.
  const reopen = await sql
    .prepare<UpdateQueryResponse>(
      `UPDATE findings
       SET decision_statement = ?, verdict = ?, explanation = ?, suggestion = ?, confidence = ?, context = ?, status = 'open', resolved_by = '', created_at = ?
       WHERE id = ? AND status = 'resolved' AND resolved_by IN ('auto-recheck', 'decision-removed')`,
    )
    .bindParams(f.decision_statement, f.verdict, f.explanation, f.suggestion, f.confidence, f.context ?? null, ts, id)
    .execute();
  return { id, claimed: (reopen.rows?.affectedRows ?? 0) > 0 };
}

/**
 * Resolve previously open findings for a target when a fresh check confirms those
 * decisions no longer conflict/risk (leaving manually dismissed rows untouched).
 */
export async function resolveObsoleteOpenFindings(
  targetType: TargetType,
  targetId: string,
  keepDecisionIds: string[],
): Promise<number> {
  await ensureSchema();
  if (keepDecisionIds.length === 0) {
    const r = await sql
      .prepare<UpdateQueryResponse>(
        "UPDATE findings SET status = 'resolved', resolved_by = 'auto-recheck' WHERE target_type = ? AND target_id = ? AND status = 'open'",
      )
      .bindParams(targetType, targetId)
      .execute();
    return r.rows?.affectedRows ?? 0;
  }
  const unique = Array.from(new Set(keepDecisionIds));
  const placeholders = unique.map(() => '?').join(', ');
  const r = await sql
    .prepare<UpdateQueryResponse>(
      `UPDATE findings SET status = 'resolved', resolved_by = 'auto-recheck' WHERE target_type = ? AND target_id = ? AND status = 'open' AND decision_id NOT IN (${placeholders})`,
    )
    .bindParams(targetType, targetId, ...unique)
    .execute();
  return r.rows?.affectedRows ?? 0;
}

export async function deleteFindingById(id: string): Promise<void> {
  await ensureSchema();
  await sql.prepare('DELETE FROM findings WHERE id = ?').bindParams(id).execute();
}

export async function getFindingById(id: string): Promise<FindingRow | undefined> {
  await ensureSchema();
  const r = await sql.prepare<FindingRow>('SELECT * FROM findings WHERE id = ?').bindParams(id).execute();
  return r.rows[0];
}

export async function listFindings(targetType: string, targetId: string): Promise<FindingRow[]> {
  await ensureSchema();
  const r = await sql
    .prepare<FindingRow>('SELECT * FROM findings WHERE target_type = ? AND target_id = ? ORDER BY created_at DESC')
    .bindParams(targetType, targetId)
    .execute();
  return r.rows;
}

export async function listFindingsForDecisions(
  decisionIds: string[],
  opts: { includeResolved?: boolean } = {},
): Promise<FindingRow[]> {
  if (decisionIds.length === 0) return [];
  await ensureSchema();
  const unique = Array.from(new Set(decisionIds)).slice(0, 50);
  const placeholders = unique.map(() => '?').join(', ');
  const statusFilter = opts.includeResolved ? "status IN ('open', 'resolved')" : "status = 'open'";
  const r = await sql
    .prepare<FindingRow>(
      `SELECT * FROM findings WHERE decision_id IN (${placeholders}) AND ${statusFilter} ORDER BY created_at DESC`,
    )
    .bindParams(...unique)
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
  return (r.rows?.affectedRows ?? 0) > 0;
}

export interface IssueCheckInfo {
  issue_key: string;
  content_hash: string;
  considered_count: number;
  total_decisions: number;
  checked_at: string;
}

export async function getIssueCheckHash(issueKey: string): Promise<string | undefined> {
  await ensureSchema();
  const r = await sql
    .prepare<{ content_hash: string }>('SELECT content_hash FROM issue_checks WHERE issue_key = ?')
    .bindParams(issueKey)
    .execute();
  return r.rows[0]?.content_hash;
}

export async function getIssueCheckInfo(issueKey: string): Promise<IssueCheckInfo | undefined> {
  await ensureSchema();
  const r = await sql
    .prepare<IssueCheckInfo>('SELECT * FROM issue_checks WHERE issue_key = ?')
    .bindParams(issueKey)
    .execute();
  return r.rows[0];
}

export async function upsertIssueCheckHash(
  issueKey: string,
  contentHash: string,
  consideredCount = 0,
  totalDecisions = 0,
): Promise<void> {
  await ensureSchema();
  await sql
    .prepare(
      `INSERT INTO issue_checks (issue_key, content_hash, considered_count, total_decisions, checked_at)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         content_hash = VALUES(content_hash),
         considered_count = VALUES(considered_count),
         total_decisions = VALUES(total_decisions),
         checked_at = VALUES(checked_at)`,
    )
    .bindParams(issueKey, contentHash, consideredCount, totalDecisions, mysqlNow())
    .execute();
}
