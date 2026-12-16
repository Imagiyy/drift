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

