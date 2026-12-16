/** Structured logs (one JSON line per event) so `forge logs` output is greppable. */
type Fields = Record<string, unknown>;

function emit(level: 'info' | 'warn' | 'error', event: string, fields: Fields = {}) {
  const line = JSON.stringify({ level, event, ...fields });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const log = {
  info: (event: string, fields?: Fields) => emit('info', event, fields),
  warn: (event: string, fields?: Fields) => emit('warn', event, fields),
  error: (event: string, fields?: Fields) => emit('error', event, fields),
};

export function errMessage(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const extra = e as Error & { code?: unknown; context?: unknown };
  if (extra.context && typeof extra.context === 'object') {
    return `${e.message}${extra.code ? ` (${String(extra.code)})` : ''}: ${JSON.stringify(extra.context).slice(0, 400)}`;
  }
  return e.message;
}
