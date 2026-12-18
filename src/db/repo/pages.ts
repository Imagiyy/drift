import { sql } from '@forge/sql';
import { ensureSchema } from '../schema';
import type { PageRow } from '../../types/decision';

export type { PageRow };

export async function getPage(pageId: string): Promise<PageRow | undefined> {
  await ensureSchema();
  const r = await sql.prepare<PageRow>('SELECT * FROM pages WHERE page_id = ?').bindParams(pageId).execute();
  return r.rows[0];
}

export async function listPages(limit = 500): Promise<PageRow[]> {
  await ensureSchema();
  const safeLimit = Math.max(1, Math.min(2000, Math.trunc(Number(limit) || 500)));
  const r = await sql.prepare<PageRow>(`SELECT * FROM pages ORDER BY indexed_at DESC LIMIT ${safeLimit}`).execute();
  return r.rows;
}

export async function updatePageTeam(pageId: string, teamId: string, ownerTeamName: string): Promise<void> {
  await ensureSchema();
  await sql
    .prepare('UPDATE pages SET team_id = ?, owner_team_name = ? WHERE page_id = ?')
    .bindParams(teamId.slice(0, 128), ownerTeamName.slice(0, 255), pageId)
    .execute();
}

export async function deletePage(pageId: string): Promise<void> {
  await ensureSchema();
  const existing = await sql
    .prepare<{ id: string }>('SELECT id FROM decisions WHERE page_id = ?')
    .bindParams(pageId)
    .execute();
  const ids = existing.rows.map((r) => r.id).filter(Boolean);
  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(', ');
    await sql
      .prepare(
        `UPDATE findings SET status = 'resolved', resolved_by = 'decision-removed' WHERE status = 'open' AND decision_id IN (${placeholders})`,
      )
      .bindParams(...ids)
      .execute();
  }
  await sql.prepare('DELETE FROM decisions WHERE page_id = ?').bindParams(pageId).execute();
  await sql.prepare('DELETE FROM pages WHERE page_id = ?').bindParams(pageId).execute();
  // Remove cached relationship rows using the decision ids collected above (a subquery
  // after DELETE FROM decisions would return no rows).
  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(', ');
    await sql
      .prepare(
        `DELETE FROM links WHERE (from_kind = 'page' AND from_id = ?) OR (to_kind = 'page' AND to_id = ?) OR (from_kind = 'decision' AND from_id IN (${placeholders})) OR (to_kind = 'decision' AND to_id IN (${placeholders}))`,
      )
      .bindParams(pageId, pageId, ...ids, ...ids)
      .execute();
  } else {
    await sql
      .prepare("DELETE FROM links WHERE (from_kind = 'page' AND from_id = ?) OR (to_kind = 'page' AND to_id = ?)")
      .bindParams(pageId, pageId)
      .execute();
  }
}
