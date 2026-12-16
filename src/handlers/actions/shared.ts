import { errMessage, log } from '../../lib/log';

export const str = (v: unknown, max = 100_000): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * Every Rovo/MCP action returns JSON and never throws to the caller: errors
 * become a readable `{ error }` payload the agent can relay.
 */
export async function safely<T>(name: string, fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    log.error(`action.${name}.failed`, { error: errMessage(e) });
    return { error: errMessage(e) };
  }
}
