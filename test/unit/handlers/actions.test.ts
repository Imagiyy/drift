import { describe, expect, it, vi } from 'vitest';
import { dismissFinding } from '../../../src/handlers/actions/dismissFinding';
import { mockPrepare } from '../../helpers/forgeMocks';

describe('dismissFinding action', () => {
  it('updates finding status and writes an audit row', async () => {
    const boundCalls: unknown[][] = [];
    let callIdx = 0;
    mockPrepare.mockImplementation(() => {
      const idx = callIdx++;
      const bound = {
        execute: vi.fn(async () => (idx === 0 ? { rows: { affectedRows: 1 } } : { rows: [] })),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          boundCalls.push(args);
          return bound;
        }),
        execute: bound.execute,
      };
    });

    const res = await dismissFinding({ findingId: 'f-1', resolution: 'resolved' }, { principal: { accountId: 'u-42' } });
    expect(res).toMatchObject({ findingId: 'f-1', status: 'resolved' });
    expect(boundCalls.some((args) => args.includes('finding.resolved') && args.includes('u-42'))).toBe(true);
  });

  it('returns an error when the finding does not exist without writing audit', async () => {
    const boundCalls: unknown[][] = [];
    mockPrepare.mockImplementation(() => {
      const bound = {
        execute: vi.fn(async () => ({ rows: { affectedRows: 0 } })),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          boundCalls.push(args);
          return bound;
        }),
        execute: bound.execute,
      };
    });

    const res = await dismissFinding({ findingId: 'missing' }, { accountId: 'u-42' });
    expect(res).toEqual({ error: 'No finding with id missing.' });
    expect(boundCalls).toHaveLength(1);
  });
});

