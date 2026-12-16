import { describe, expect, it, vi } from 'vitest';
import { detectAndMarkSupersessions, vetSupersessions } from '../../../src/services/supersession';
import { makeDecision } from '../../helpers/factories';
import { mockChat, mockPrepare } from '../../helpers/forgeMocks';

describe('vetSupersessions', () => {
  const candidates = [
    makeDecision({ id: 'old-1', page_id: 'p-old', statement: 'Billing calls Ledger over REST' }),
    makeDecision({ id: 'old-2', page_id: 'p-old', statement: 'Use Postgres' }),
  ];

  it('keeps valid matches and drops hallucinated ids, out-of-range indices, and duplicates', () => {
    const valid = vetSupersessions(
      [
        { old_decision_id: 'old-1', new_decision_index: 0, reason: 'Replaced by event bus' },
        { old_decision_id: 'old-1', new_decision_index: 0, reason: 'Duplicate' },
        { old_decision_id: 'hallucinated', new_decision_index: 0, reason: 'Bad id' },
        { old_decision_id: 'old-2', new_decision_index: 5, reason: 'Bad index' },
        { garbage: true },
      ],
      candidates,
      ['new-1'],
    );
    expect(valid).toEqual([{ oldDecisionId: 'old-1', supersededById: 'new-1', reason: 'Replaced by event bus' }]);
  });
});

describe('detectAndMarkSupersessions', () => {
  it('detects and marks older decisions from other pages as superseded', async () => {
    const older = makeDecision({
      id: 'old-rest',
      page_id: 'p-1',
      statement: 'Billing service calls Ledger service synchronously over REST',
      tags: 'billing,ledger',
    });
    const samePage = makeDecision({
      id: 'same-page',
      page_id: 'p-2',
      statement: 'Billing uses Kafka',
    });

    const boundCalls: unknown[][] = [];
    let callCount = 0;
    mockPrepare.mockImplementation(() => {
      const idx = callCount++;
      const bound = {
        execute: vi.fn(async () => (idx === 0 ? { rows: [older, samePage] } : { rows: [] })),
      };
      return {
        bindParams: vi.fn((...args: unknown[]) => {
          boundCalls.push(args);
          return bound;
        }),
        execute: bound.execute,
      };
    });

    mockChat.mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: JSON.stringify({
              superseded: [
                {
                  old_decision_id: 'old-rest',
                  new_decision_index: 0,
                  reason: 'Replaced synchronous REST with Kafka events',
                },
                { old_decision_id: 'same-page', new_decision_index: 0, reason: 'Should be ignored' },
              ],
            }),
          },
        },
      ],
      usage: { total_tokens: 80 },
    });

    const count = await detectAndMarkSupersessions('p-2', [
      {
        id: 'new-kafka',
        statement: 'Billing must never call Ledger directly; use Kafka events',
        scope: 'billing',
        rationale: '',
      },
    ]);

    expect(count).toBe(1);
    expect(boundCalls.some((args) => args[0] === 'new-kafka' && args[1] === 'old-rest')).toBe(true);
  });
});
