import { describe, expect, it } from 'vitest';
import { isExpired, mysqlNow, parseMysqlDate } from '../../../src/lib/time';

describe('time helpers', () => {
  it('formats UTC dates as MySQL DATETIME literals', () => {
    expect(mysqlNow(new Date('2026-12-16T20:15:09.123Z'))).toBe('2026-12-16 20:15:09');
  });

  it('parses MySQL DATETIME literals as UTC and checks TTL', () => {
    const base = parseMysqlDate('2026-12-16 20:00:00');
    expect(isExpired('2026-12-16 20:00:00', 60_000, base + 30_000)).toBe(false);
    expect(isExpired('2026-12-16 20:00:00', 60_000, base + 60_000)).toBe(true);
    expect(isExpired('not-a-date', 60_000, base)).toBe(true);
  });
});

