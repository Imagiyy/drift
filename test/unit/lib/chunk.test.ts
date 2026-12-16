import { describe, expect, it } from 'vitest';
import { chunkStorage, chunkText } from '../../../src/lib/chunk';

describe('chunkText', () => {
  it('returns single chunk when under limit', () => {
    expect(chunkText('hello world', 100)).toEqual(['hello world']);
  });

  it('splits on markdown headings and packs within maxChars', () => {
    const md = ['# Auth\n\nTokens expire in 15m.', '# DB\n\nUse Postgres.', '# API\n\nVersion under /v1.'].join('\n\n');
    const chunks = chunkText(md, 40);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(40);
    expect(chunks.join('\n\n')).toContain('Tokens expire in 15m.');
    expect(chunks.join('\n\n')).toContain('Version under /v1.');
  });

  it('splits giant single paragraphs without dropping characters', () => {
    const big = 'a'.repeat(250);
    const chunks = chunkText(big, 100);
    expect(chunks).toHaveLength(3);
    expect(chunks.join('')).toBe(big);
  });
});

describe('chunkStorage', () => {
  it('splits 100k-char storage HTML by headings without truncating', () => {
    const sections = Array.from({ length: 20 }, (_, i) => `<h2>Section ${i}</h2><p>${'x'.repeat(5500)}</p>`).join('');
    const chunks = chunkStorage(sections, 30_000);
    expect(chunks.length).toBeGreaterThanOrEqual(4);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(30_000);
    expect(chunks[0]).toContain('Section 0');
    expect(chunks.at(-1)).toContain('Section 19');
  });
});

