import { sql, type UpdateQueryResponse } from '@forge/sql';
import { createHash } from 'node:crypto';
import { CONFIG } from '../../config';
import { mysqlNow } from '../../lib/time';
import type { EntityKind, Link } from '../../types/graph';
import { ensureSchema } from '../schema';

export interface LinkRow {
  id: string;
  from_kind: EntityKind;
  from_id: string;
  from_title: string;
  from_url: string;
  to_kind: EntityKind;
  to_id: string;
  to_title: string;
  to_url: string;
  relation: string;
  source: 'twg' | 'rest' | 'derived';
  updated_at: string;
  expires_at: string | null;
}

export function linkIdFor(
  fromKind: EntityKind,
  fromId: string,
  relation: string,
  toKind: EntityKind,
  toId: string,
): string {
  return createHash('sha256')
    .update(`link\0${fromKind}\0${fromId}\0${relation}\0${toKind}\0${toId}`)
    .digest('hex')
    .slice(0, 32);
}

export async function upsertLink(link: Link & { ttlSeconds?: number }): Promise<string> {
  await ensureSchema();
  const id = linkIdFor(link.from.kind, link.from.id, link.relation, link.to.kind, link.to.id);
  const now = new Date();
  const updatedAt = mysqlNow(now);
  const ttl = link.ttlSeconds ?? CONFIG.linkCacheTtlSeconds;
  const expiresAt = ttl > 0 ? mysqlNow(new Date(now.getTime() + ttl * 1000)) : null;

  await sql
    .prepare(
      `INSERT INTO links (id, from_kind, from_id, from_title, from_url, to_kind, to_id, to_title, to_url, relation, source, updated_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         from_title = VALUES(from_title),
         from_url = VALUES(from_url),
         to_title = VALUES(to_title),
         to_url = VALUES(to_url),
         source = VALUES(source),
         updated_at = VALUES(updated_at),
         expires_at = VALUES(expires_at)`,
    )
    .bindParams(
      id,
      link.from.kind,
      link.from.id.slice(0, 255),
      (link.from.title ?? '').slice(0, 512),
      (link.from.url ?? '').slice(0, 1024),
      link.to.kind,
      link.to.id.slice(0, 255),
      (link.to.title ?? '').slice(0, 512),
      (link.to.url ?? '').slice(0, 1024),
      link.relation.slice(0, 64),
      link.source ?? 'derived',
      updatedAt,
      expiresAt,
    )
    .execute();
  return id;
}

export async function listLinksForEntity(kind: EntityKind, id: string): Promise<Link[]> {
  await ensureSchema();
  const now = mysqlNow();
  const r = await sql
    .prepare<LinkRow>(
      `SELECT * FROM links
       WHERE ((from_kind = ? AND from_id = ?) OR (to_kind = ? AND to_id = ?))
         AND (expires_at IS NULL OR expires_at > ?)
       ORDER BY updated_at DESC
       LIMIT 100`,
    )
    .bindParams(kind, id, kind, id, now)
    .execute();

  return r.rows.map((row) => ({
    from: { kind: row.from_kind, id: row.from_id, title: row.from_title || undefined, url: row.from_url || undefined },
    to: { kind: row.to_kind, id: row.to_id, title: row.to_title || undefined, url: row.to_url || undefined },
    relation: row.relation,
    source: row.source,
  }));
}

export async function pruneExpiredLinks(): Promise<number> {
  await ensureSchema();
  const r = await sql
    .prepare<UpdateQueryResponse>('DELETE FROM links WHERE expires_at IS NOT NULL AND expires_at <= ?')
    .bindParams(mysqlNow())
    .execute();
  return r.rows?.affectedRows ?? 0;
}
