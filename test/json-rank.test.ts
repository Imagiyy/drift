import { describe, expect, it } from 'vitest';
import { extractJson } from '../src/lib/json';
import { rank, tokenize } from '../src/lib/rank';

describe('extractJson', () => {
  it('parses bare JSON', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
  });
  it('parses fenced JSON with surrounding prose', () => {
    expect(extractJson('Here you go:\n```json\n{"decisions":[]}\n```\nDone.')).toEqual({ decisions: [] });
  });
  it('handles braces inside strings', () => {
    expect(extractJson('x {"s":"a } b {","n":{"m":2}} y')).toEqual({ s: 'a } b {', n: { m: 2 } });
  });
  it('throws when there is no object', () => {
    expect(() => extractJson('no json here')).toThrow(/No JSON/);
    expect(() => extractJson('{"a":')).toThrow(/Unterminated/);
  });
});

describe('rank', () => {
  const docs = [
    { id: '1', text: 'Access tokens expire after 15 minutes; refresh tokens are rotated' },
    { id: '2', text: 'We use PostgreSQL for billing data' },
    { id: '3', text: 'Billing service must never call the ledger service directly' },
    { id: '4', text: 'All public APIs are versioned under /v1' },
  ];

  it('tokenizes, dropping stopwords and numbers', () => {
    expect(tokenize('We must use the PostgreSQL 15 database')).toEqual(['postgresql', 'database']);
  });

  it('ranks the most relevant decisions first', () => {
    const r = rank('Billing should call ledger synchronously', docs, 2);
    expect(r[0]!.id).toBe('3');
    expect(r.map((x) => x.id)).toContain('2');
  });

  it('returns nothing for an unrelated query', () => {
    expect(rank('kubernetes helm charts', docs, 3)).toEqual([]);
  });
});
