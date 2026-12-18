import { sql } from '@forge/sql';
import { mysqlNow } from '../../lib/time';
import { ensureSchema } from '../schema';

export interface SettingsRow {
  id: string;
  watched_spaces: string;
  min_finding_confidence: number;
  min_decision_confidence: number;
  comment_mode: string;
  extract_model: string;
  check_model: string;
  stale_task_project_key?: string;
  updated_at: string;
}

const SINGLETON_ID = 'default';

export async function getSettingsRow(): Promise<SettingsRow | undefined> {
  await ensureSchema();
  const r = await sql.prepare<SettingsRow>('SELECT * FROM settings WHERE id = ?').bindParams(SINGLETON_ID).execute();
  return r.rows[0];
}

export async function upsertSettingsRow(row: Omit<SettingsRow, 'id' | 'updated_at'>): Promise<void> {
  await ensureSchema();
  const ts = mysqlNow();
  await sql
    .prepare(
      `INSERT INTO settings (id, watched_spaces, min_finding_confidence, min_decision_confidence, comment_mode, extract_model, check_model, stale_task_project_key, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE watched_spaces = VALUES(watched_spaces),
         min_finding_confidence = VALUES(min_finding_confidence),
         min_decision_confidence = VALUES(min_decision_confidence),
         comment_mode = VALUES(comment_mode),
         extract_model = VALUES(extract_model),
         check_model = VALUES(check_model),
         stale_task_project_key = VALUES(stale_task_project_key),
         updated_at = VALUES(updated_at)`,
    )
    .bindParams(
      SINGLETON_ID,
      row.watched_spaces,
      row.min_finding_confidence,
      row.min_decision_confidence,
      row.comment_mode,
      row.extract_model,
      row.check_model,
      (row.stale_task_project_key ?? '').slice(0, 32),
      ts,
    )
    .execute();
}
