import { describe, expect, it } from 'vitest';
import { vetDecisions } from '../../../src/services/indexer';

describe('vetDecisions', () => {
  const page = 'We decided: all public APIs are versioned under /v1. Tokens expire after 15 minutes.';

  it('keeps grounded, confident decisions and drops hallucinated quotes', () => {
    const { kept, rejected } = vetDecisions(
      [
        { statement: 'Public APIs are versioned', source_quote: 'all public APIs are versioned under /v1', confidence: 0.9 },
        { statement: 'We use GraphQL everywhere', source_quote: 'we use GraphQL everywhere', confidence: 0.95 },
        { statement: 'Tokens expire after 15 minutes', source_quote: 'Tokens expire after 15 minutes', confidence: 0.3 },
        { garbage: true },
      ],
      page,
    );
    expect(kept.map((d) => d.statement)).toEqual(['Public APIs are versioned']);
    expect(rejected).toBe(3);
  });

  it('deduplicates identical statements', () => {
    const d = { statement: 'Tokens expire after 15 minutes', source_quote: 'Tokens expire after 15 minutes', confidence: 0.9 };
    expect(vetDecisions([d, { ...d, statement: 'tokens expire after 15 minutes!' }], page).kept).toHaveLength(1);
  });
});
