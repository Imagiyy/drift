import { describe, expect, it } from 'vitest';
import { selectCandidates, vetFindings } from '../../../src/services/checker';
import { makeDecision } from '../../helpers/factories';

describe('vetFindings', () => {
  const candidates = [
    makeDecision({ id: 'd1', statement: 'Billing must never call ledger directly' }),
    makeDecision({ id: 'd2', statement: 'Use Postgres' }),
  ];

  it('drops unknown ids, low confidence and duplicates; orders conflicts first', () => {
    const out = vetFindings(
      [
        { decision_id: 'd2', verdict: 'risk', explanation: 'Adds a Mongo dependency', confidence: 0.95 },
        { decision_id: 'd1', verdict: 'conflict', explanation: 'Calls ledger over HTTP', confidence: 0.8 },
        { decision_id: 'd1', verdict: 'conflict', explanation: 'duplicate finding', confidence: 0.99 },
        { decision_id: 'ghost', verdict: 'conflict', explanation: 'made-up decision', confidence: 0.99 },
        { decision_id: 'd2', verdict: 'risk', explanation: 'too unsure', confidence: 0.2 },
      ],
      candidates,
      0.7,
    );
    expect(out.map((f) => [f.decision.id, f.verdict])).toEqual([
      ['d1', 'conflict'],
      ['d2', 'risk'],
    ]);
  });
});

describe('selectCandidates', () => {
  it('sends everything when the log is small', () => {
    const all = [makeDecision({ id: 'a', statement: 'x' }), makeDecision({ id: 'b', statement: 'y' })];
    expect(selectCandidates('anything', all, new Map(), 5)).toHaveLength(2);
  });

  it('ranks and demotes frequently dismissed decisions', () => {
    const all = [
      makeDecision({ id: 'a', statement: 'Billing service calls ledger through the event bus' }),
      makeDecision({ id: 'b', statement: 'Billing service calls ledger only via events' }),
      ...Array.from({ length: 10 }, (_, i) => makeDecision({ id: `n${i}`, statement: `Unrelated frontend convention ${i}` })),
    ];
    const picked = selectCandidates('billing ledger call', all, new Map([['a', 5]]), 2);
    expect(picked.map((d) => d.id)).toEqual(['b', 'a']);
  });
});
