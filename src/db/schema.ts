import { getAppContext } from '@forge/api';
import { migrationRunner, sql } from '@forge/sql';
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
  [
    'v004_settings',
    `CREATE TABLE IF NOT EXISTS settings (
      id VARCHAR(32) PRIMARY KEY,
      watched_spaces TEXT NOT NULL,
      min_finding_confidence DOUBLE NOT NULL DEFAULT 0.7,
      min_decision_confidence DOUBLE NOT NULL DEFAULT 0.5,
      comment_mode VARCHAR(32) NOT NULL DEFAULT 'comment',
      extract_model VARCHAR(64) NOT NULL DEFAULT 'claude-haiku-5-5',
      check_model VARCHAR(64) NOT NULL DEFAULT 'claude-sonnet-5-5',
      updated_at DATETIME NOT NULL
    )`,
  ],
  [
    'v005_audit',
    `CREATE TABLE IF NOT EXISTS audit (
      id VARCHAR(64) PRIMARY KEY,
      actor_account_id VARCHAR(128) NOT NULL,
      action VARCHAR(64) NOT NULL,
      target_type VARCHAR(32) NOT NULL,
      target_id VARCHAR(255) NOT NULL,
      details TEXT NOT NULL,
      created_at DATETIME NOT NULL,
      INDEX idx_audit_target (target_type, target_id),
      INDEX idx_audit_created (created_at)
    )`,
  ],
  [
    'v006_links',
    `CREATE TABLE IF NOT EXISTS links (
      id VARCHAR(64) PRIMARY KEY,
      from_kind VARCHAR(32) NOT NULL,
      from_id VARCHAR(255) NOT NULL,
      from_title VARCHAR(512) NOT NULL DEFAULT '',
      from_url VARCHAR(1024) NOT NULL DEFAULT '',
      to_kind VARCHAR(32) NOT NULL,
      to_id VARCHAR(255) NOT NULL,
      to_title VARCHAR(512) NOT NULL DEFAULT '',
      to_url VARCHAR(1024) NOT NULL DEFAULT '',
      relation VARCHAR(64) NOT NULL,
      source VARCHAR(32) NOT NULL DEFAULT 'derived',
      updated_at DATETIME NOT NULL,
      expires_at DATETIME NULL,
      INDEX idx_links_from (from_kind, from_id),
      INDEX idx_links_to (to_kind, to_id)
    )`,
  ],
  [
    'v007_decisions_lifecycle',
    `ALTER TABLE decisions
      ADD COLUMN status VARCHAR(32) NOT NULL DEFAULT 'active',
      ADD COLUMN stale_reason TEXT NULL,
      ADD COLUMN stale_since DATETIME NULL,
      ADD COLUMN source_kind VARCHAR(32) NOT NULL DEFAULT 'confluence',
      ADD COLUMN superseded_by VARCHAR(64) NULL`,
  ],
  [
    'v008_issue_checks',
    `CREATE TABLE IF NOT EXISTS issue_checks (
      issue_key VARCHAR(64) PRIMARY KEY,
      content_hash VARCHAR(16) NOT NULL,
      checked_at DATETIME NOT NULL
    )`,
  ],
  [
    'v009_findings_context',
    `ALTER TABLE findings
      ADD COLUMN context TEXT NULL`,
  ],
  ['v009b_findings_target_status_idx', `CREATE INDEX idx_findings_target_status ON findings (target_type, status)`],
  [
    'v010_pages_team',
    `ALTER TABLE pages
      ADD COLUMN team_id VARCHAR(128) NOT NULL DEFAULT '',
      ADD COLUMN owner_team_name VARCHAR(255) NOT NULL DEFAULT ''`,
  ],
  [
    'v011_settings_stale_project',
    `ALTER TABLE settings
      ADD COLUMN stale_task_project_key VARCHAR(32) NOT NULL DEFAULT ''`,
  ],
  [
    'v012_issue_checks_coverage',
    `ALTER TABLE issue_checks
      ADD COLUMN considered_count INT NOT NULL DEFAULT 0,
      ADD COLUMN total_decisions INT NOT NULL DEFAULT 0`,
  ],
];

const readyByInstall = new Map<string, Promise<void>>();
const MAX_CACHED_INSTALLS = 200;

function currentInstallKey(): string | undefined {
  try {
    const ctx = getAppContext();
    const id = ctx?.installationAri?.installationId?.trim();
    if (id) return id;
    const ari = ctx?.installationAri ? String(ctx.installationAri).trim() : '';
    return ari || undefined;
  } catch {
    return undefined;
  }
}

export async function runMigrations(): Promise<string[]> {
  let runner = migrationRunner;
  for (const [name, ddl] of MIGRATIONS) runner = runner.enqueue(name, ddl);
  const applied = await runner.run();
  if (applied.length) log.info('db.migrated', { applied });
  return applied;
}

export function resetSchemaCache(): void {
  readyByInstall.clear();
}

async function ensureMigrated(): Promise<void> {
  try {
    // Probe via standard SELECT (/api/v1/execute, 150 req/s) so already-migrated cold
    // containers avoid consuming Forge SQL's 25 DDL/min quota on migrationRunner.run().
    // `__migrations` is the table created by @forge/sql's migrationRunner
    // (verified in node_modules/@forge/sql/out/migration.js).
    const r = await sql.prepare<{ name: string }>('SELECT name FROM __migrations').execute();
    const applied = new Set(r.rows.map((row) => row.name));
    if (MIGRATIONS.every(([name]) => applied.has(name))) return;
  } catch {
    // __migrations doesn't exist yet on a fresh install; run full migrations below.
  }
  await runMigrations();
}

/**
 * Memoised per `installationId` (never globally across customer sites) so warm
 * containers avoid repeating checks without leaking migration state across tenants.
 */
export function ensureSchema(): Promise<void> {
  const key = currentInstallKey();
  if (!key) {
    return ensureMigrated();
  }
  const existing = readyByInstall.get(key);
  if (existing) return existing;
  if (readyByInstall.size >= MAX_CACHED_INSTALLS) readyByInstall.clear();

  const ready = ensureMigrated().then(
    () => undefined,
    (e) => {
      readyByInstall.delete(key);
      throw e;
    },
  );
  readyByInstall.set(key, ready);
  return ready;
}
