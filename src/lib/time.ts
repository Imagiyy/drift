/** Format a Date as a UTC MySQL DATETIME literal (`YYYY-MM-DD HH:MM:SS`). */
export function mysqlNow(date: Date = new Date()): string {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

/** Parse a UTC MySQL DATETIME string into epoch milliseconds. */
export function parseMysqlDate(value: string): number {
  const iso = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  return Date.parse(iso);
}

/** Check whether `updatedAt` (epoch ms or MySQL DATETIME) is older than `ttlMs`. */
export function isExpired(updatedAt: number | string, ttlMs: number, nowMs: number = Date.now()): boolean {
  const ts = typeof updatedAt === 'number' ? updatedAt : parseMysqlDate(updatedAt);
  if (!Number.isFinite(ts)) return true;
  return nowMs - ts >= ttlMs;
}

