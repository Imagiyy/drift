import { sql } from '@forge/sql';
import { ensureSchema } from '../schema';
import type { PageRow } from '../../types/decision';

export type { PageRow };

export async function getPage(pageId: string): Promise<PageRow | undefined> {
  await ensureSchema();
  const r = await sql.prepare<PageRow>('SELECT * FROM pages WHERE page_id = ?').bindParams(pageId).execute();
  return r.rows[0];
}

export async function deletePage(pageId: string): Promise<void> {
  await ensureSchema();
  await sql.prepare('DELETE FROM decisions WHERE page_id = ?').bindParams(pageId).execute();
  await sql.prepare('DELETE FROM pages WHERE page_id = ?').bindParams(pageId).execute();
}
