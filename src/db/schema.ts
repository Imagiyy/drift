import { migrationRunner } from '@forge/sql';
import { log } from '../lib/log';

/**
 * Forge SQL (MySQL-compatible). Migrations are append-only and idempotent:
 * never edit a shipped migration, add a new one.
 */
const MIGRATIONS: Array<[string, string]> = [
  [
    'v001_pages',
    `CREATE TABLE IF NOT EXISTS pages (
      page_id VARCHAR(64) PRIMARY KEY,
      title VARCHAR(512) NOT NULL,
      space_key VARCHAR(255) NOT NULL DEFAULT '',
      version INT NOT NULL DEFAULT 0,
      content_hash VARCHAR(16) NOT NULL,
      url VARCHAR(1024) NOT NULL DEFAULT '',
      owner_account_id VARCHAR(128) NOT NULL DEFAULT '',
      decision_count INT NOT NULL DEFAULT 0,
      indexed_at DATETIME NOT NULL
    )`,
  ],
  [
    'v002_decisions',
    `CREATE TABLE IF NOT EXISTS decisions (
      id VARCHAR(64) PRIMARY KEY,
      page_id VARCHAR(64) NOT NULL,
      statement TEXT NOT NULL,
      rationale TEXT NOT NULL,
      scope VARCHAR(255) NOT NULL DEFAULT '',
      tags VARCHAR(512) NOT NULL DEFAULT '',
      source_quote TEXT NOT NULL,
      confidence DOUBLE NOT NULL,
      created_at DATETIME NOT NULL,
      INDEX idx_decisions_page (page_id)
    )`,
  ],
  [
    'v003_findings',
    `CREATE TABLE IF NOT EXISTS findings (
      id VARCHAR(64) PRIMARY KEY,
      target_type VARCHAR(16) NOT NULL,
      target_id VARCHAR(255) NOT NULL,
      decision_id VARCHAR(64) NOT NULL,
      decision_statement TEXT NOT NULL,
      verdict VARCHAR(16) NOT NULL,
      explanation TEXT NOT NULL,
      suggestion TEXT NOT NULL,
      confidence DOUBLE NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'open',
      resolved_by VARCHAR(128) NOT NULL DEFAULT '',
      created_at DATETIME NOT NULL,
      INDEX idx_findings_target (target_type, target_id),
      INDEX idx_findings_decision (decision_id)
    )`,
  ],
];

let ready: Promise<void> | undefined;

export async function runMigrations(): Promise<string[]> {
  let runner = migrationRunner;
  for (const [name, ddl] of MIGRATIONS) runner = runner.enqueue(name, ddl);
  const applied = await runner.run();
  if (applied.length) log.info('db.migrated', { applied });
  return applied;
}

/** Memoised per warm runtime so hot paths don't re-check migrations. */
export function ensureSchema(): Promise<void> {
  ready ??= runMigrations().then(
    () => undefined,
    (e) => {
      ready = undefined;
      throw e;
    },
  );
  return ready;
}
