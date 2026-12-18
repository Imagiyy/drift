import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/types/settings';
import { getSettings, normalizeSettings, resetSettingsCache, updateSettings } from '../../../src/services/settings';
import { mockPrepare } from '../../helpers/forgeMocks';

describe('settings service', () => {
  beforeEach(() => {
    resetSettingsCache();
  });

  it('returns default settings when no row exists', async () => {
    const s = await getSettings(true);
    expect(s).toEqual(DEFAULT_SETTINGS);
  });

  it('normalizes persisted settings rows and clamps thresholds', () => {
    const s = normalizeSettings({
      id: 'default',
      watched_spaces: ' ENG, PLAT , ',
      min_finding_confidence: 1.5,
      min_decision_confidence: -0.2,
      comment_mode: 'panel-only',
      extract_model: 'claude-haiku-5-5',
      check_model: 'claude-sonnet-5-5',
      updated_at: '2026-12-16 20:00:00',
    });
    expect(s.watchedSpaces).toEqual(['ENG', 'PLAT']);
    expect(s.minFindingConfidence).toBe(0.99);
    expect(s.minDecisionConfidence).toBe(0.1);
    expect(s.commentMode).toBe('panel-only');
  });

  it('always reads fresh settings from SQL without module-scoped caching across sites', async () => {
    let currentRow = {
      id: 'default',
      watched_spaces: 'SITE_A',
      min_finding_confidence: 0.7,
      min_decision_confidence: 0.5,
      comment_mode: 'comment',
      extract_model: 'claude-haiku-5-5',
      check_model: 'claude-sonnet-5-5',
      stale_task_project_key: 'ALPHA',
      updated_at: '2026-12-17 00:00:00',
    };
    mockPrepare.mockImplementation(() => {
      const bound = { execute: vi.fn(async () => ({ rows: [currentRow] })) };
      return { bindParams: vi.fn(() => bound), execute: bound.execute };
    });

    const first = await getSettings();
    expect(first.watchedSpaces).toEqual(['SITE_A']);
    expect(first.staleTaskProjectKey).toBe('ALPHA');

    currentRow = {
      ...currentRow,
      watched_spaces: 'SITE_B',
      comment_mode: 'panel-only',
      stale_task_project_key: 'BETA',
    };
    const second = await getSettings();
    expect(second.watchedSpaces).toEqual(['SITE_B']);
    expect(second.commentMode).toBe('panel-only');
    expect(second.staleTaskProjectKey).toBe('BETA');
  });

  it('persists updates and writes an audit entry', async () => {
    const calls: unknown[][] = [];
    mockPrepare.mockImplementation(() => {
      const bound = {
        execute: vi.fn(async () => ({ rows: [] })),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          calls.push(args);
          return bound;
        }),
        execute: bound.execute,
      };
    });

    const updated = await updateSettings({ watchedSpaces: ['ENG'], commentMode: 'panel-only' }, 'acc-123');
    expect(updated.watchedSpaces).toEqual(['ENG']);
    expect(updated.commentMode).toBe('panel-only');
    // Expect SELECT + UPSERT settings + INSERT audit
    expect(calls.some((args) => args.includes('settings.updated') && args.includes('acc-123'))).toBe(true);
  });
});
