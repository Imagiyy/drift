import * as repo from '../db/repo';
import type { SettingsRow } from '../db/repo';
import { DEFAULT_SETTINGS, type CommentMode, type Settings } from '../types/settings';

function parseSpaces(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function clamp(n: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function normalizeProjectKey(raw?: string): string {
  const clean = (raw ?? '').trim().toUpperCase();
  return /^[A-Z][A-Z0-9_]{0,15}$/.test(clean) ? clean : '';
}

export function normalizeSettings(row?: SettingsRow): Settings {
  if (!row) return { ...DEFAULT_SETTINGS, watchedSpaces: [...DEFAULT_SETTINGS.watchedSpaces] };
  const mode: CommentMode = row.comment_mode === 'panel-only' ? 'panel-only' : 'comment';
  return {
    watchedSpaces: parseSpaces(row.watched_spaces),
    minFindingConfidence: clamp(Number(row.min_finding_confidence), 0.1, 0.99, DEFAULT_SETTINGS.minFindingConfidence),
    minDecisionConfidence: clamp(
      Number(row.min_decision_confidence),
      0.1,
      0.99,
      DEFAULT_SETTINGS.minDecisionConfidence,
    ),
    commentMode: mode,
    extractModel: row.extract_model || DEFAULT_SETTINGS.extractModel,
    checkModel: row.check_model || DEFAULT_SETTINGS.checkModel,
    staleTaskProjectKey: normalizeProjectKey(row.stale_task_project_key),
  };
}

/**
 * Always read per-installation settings directly from Forge SQL (never cached in
 * module scope across warm container invocations to guarantee multi-tenant isolation).
 */
export async function getSettings(_forceRefresh = false): Promise<Settings> {
  const row = await repo.getSettingsRow();
  return normalizeSettings(row);
}

export async function updateSettings(patch: Partial<Settings>, actorAccountId = 'unknown'): Promise<Settings> {
  const current = await getSettings();
  const next: Settings = {
    watchedSpaces: (patch.watchedSpaces ?? current.watchedSpaces).map((s) => s.trim()).filter(Boolean),
    minFindingConfidence: clamp(
      patch.minFindingConfidence ?? current.minFindingConfidence,
      0.1,
      0.99,
      current.minFindingConfidence,
    ),
    minDecisionConfidence: clamp(
      patch.minDecisionConfidence ?? current.minDecisionConfidence,
      0.1,
      0.99,
      current.minDecisionConfidence,
    ),
    commentMode:
      patch.commentMode === 'panel-only'
        ? 'panel-only'
        : patch.commentMode === 'comment'
          ? 'comment'
          : current.commentMode,
    extractModel: patch.extractModel?.trim() || current.extractModel,
    checkModel: patch.checkModel?.trim() || current.checkModel,
    staleTaskProjectKey:
      patch.staleTaskProjectKey !== undefined
        ? normalizeProjectKey(patch.staleTaskProjectKey)
        : current.staleTaskProjectKey,
  };

  await repo.upsertSettingsRow({
    watched_spaces: next.watchedSpaces.join(','),
    min_finding_confidence: next.minFindingConfidence,
    min_decision_confidence: next.minDecisionConfidence,
    comment_mode: next.commentMode,
    extract_model: next.extractModel,
    check_model: next.checkModel,
    stale_task_project_key: next.staleTaskProjectKey,
  });

  await repo.insertAudit({
    actorAccountId,
    action: 'settings.updated',
    targetType: 'settings',
    targetId: 'default',
    details: { patch },
  });

  return next;
}

export function resetSettingsCache(): void {
  // No-op: settings are always loaded directly from tenant-scoped Forge SQL.
}
