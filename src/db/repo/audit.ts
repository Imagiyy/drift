import { sql, type UpdateQueryResponse } from '@forge/sql';
import { randomUUID } from 'node:crypto';
import { mysqlNow } from '../../lib/time';
import { ensureSchema } from '../schema';

export interface AuditRow {
  id: string;
  actor_account_id: string;
  action: string;
  target_type: string;
  target_id: string;
  details: string;
  created_at: string;
}

export interface NewAuditEntry {
  actorAccountId: string;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
}

export async function insertAudit(entry: NewAuditEntry): Promise<string> {
  await ensureSchema();
  const id = randomUUID();
  await sql
    .prepare(
      `INSERT INTO audit (id, actor_account_id, action, target_type, target_id, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bindParams(
      id,
      entry.actorAccountId || 'unknown',
      entry.action,
      entry.targetType,
      entry.targetId,
      JSON.stringify(entry.details ?? {}),
      mysqlNow(),
    )
    .execute();
  return id;
}

export async function listAudit(limit = 50): Promise<AuditRow[]> {
  await ensureSchema();
  const safeLimit = Math.max(1, Math.min(1000, Math.trunc(Number(limit) || 50)));
  const r = await sql.prepare<AuditRow>(`SELECT * FROM audit ORDER BY created_at DESC LIMIT ${safeLimit}`).execute();
  return r.rows;
}

export async function claimAudit(entry: NewAuditEntry & { id: string }): Promise<boolean> {
  await ensureSchema();
  const r = await sql
    .prepare<UpdateQueryResponse>(
      `INSERT IGNORE INTO audit (id, actor_account_id, action, target_type, target_id, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bindParams(
      entry.id,
      entry.actorAccountId || 'unknown',
      entry.action,
      entry.targetType,
      entry.targetId,
      JSON.stringify(entry.details ?? {}),
      mysqlNow(),
    )
    .execute();
  return (r.rows?.affectedRows ?? 0) > 0;
}

export async function deleteAuditById(id: string): Promise<void> {
  await ensureSchema();
  await sql.prepare('DELETE FROM audit WHERE id = ?').bindParams(id).execute();
}

export async function hasAudit(action: string, targetType: string, targetId: string): Promise<boolean> {
  await ensureSchema();
  const r = await sql
    .prepare<{ id: string }>('SELECT id FROM audit WHERE action = ? AND target_type = ? AND target_id = ? LIMIT 1')
    .bindParams(action, targetType, targetId)
    .execute();
  return r.rows.length > 0;
}

export async function pruneOldAudits(action: string, cutoffMysqlDatetime: string): Promise<number> {
  await ensureSchema();
  const r = await sql
    .prepare<UpdateQueryResponse>('DELETE FROM audit WHERE action = ? AND created_at <= ?')
    .bindParams(action, cutoffMysqlDatetime)
    .execute();
  return r.rows?.affectedRows ?? 0;
}
