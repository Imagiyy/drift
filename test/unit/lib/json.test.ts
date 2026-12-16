import { describe, expect, it } from 'vitest';
import { extractJson } from '../../../src/lib/json';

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
