import * as repo from '../db/repo';
import type { SettingsRow } from '../db/repo';
import { isExpired } from '../lib/time';
import { DEFAULT_SETTINGS, type CommentMode, type Settings } from '../types/settings';

const CACHE_TTL_MS = 60_000;

let cached: { value: Settings; at: number } | undefined;

function parseSpaces(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function clamp(n: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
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
  };
}

export async function getSettings(forceRefresh = false): Promise<Settings> {
  if (!forceRefresh && cached && !isExpired(cached.at, CACHE_TTL_MS)) {
    return cached.value;
  }
  const row = await repo.getSettingsRow();
  const value = normalizeSettings(row);
  cached = { value, at: Date.now() };
  return value;
}

export async function updateSettings(patch: Partial<Settings>, actorAccountId = 'unknown'): Promise<Settings> {
  const current = await getSettings(true);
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
  };

  await repo.upsertSettingsRow({
    watched_spaces: next.watchedSpaces.join(','),
    min_finding_confidence: next.minFindingConfidence,
    min_decision_confidence: next.minDecisionConfidence,
    comment_mode: next.commentMode,
    extract_model: next.extractModel,
    check_model: next.checkModel,
  });

  await repo.insertAudit({
    actorAccountId,
    action: 'settings.updated',
    targetType: 'settings',
    targetId: 'default',
    details: { patch },
  });

  cached = { value: next, at: Date.now() };
  return next;
}

export function resetSettingsCache(): void {
  cached = undefined;
}
