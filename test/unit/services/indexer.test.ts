import { describe, expect, it } from 'vitest';
import { indexPage, vetDecisions } from '../../../src/services/indexer';
import { mockChat, mockRequestConfluence } from '../../helpers/forgeMocks';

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

describe('indexPage chunking', () => {
  it('indexes a 100k-char page across multiple chunks and deduplicates merged decisions', async () => {
    const sec1 = `<h2>Auth</h2><p>${'padding '.repeat(4500)}Access tokens expire after 15 minutes.</p>`;
    const sec2 = `<h2>Database</h2><p>${'padding '.repeat(4500)}We use PostgreSQL as our primary database.</p>`;
    const storage = sec1 + sec2;
    expect(storage.length).toBeGreaterThan(70_000);

    mockRequestConfluence
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'p-big',
          title: 'Big Spec',
          spaceId: 's-1',
          status: 'current',
          version: { number: 1 },
          body: { storage: { value: storage } },
          _links: { base: 'https://x.atlassian.net/wiki', webui: '/spaces/ENG/pages/p-big' },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ key: 'ENG' }),
      });

    mockChat
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                decisions: [
                  {
                    statement: 'Access tokens expire after 15 minutes',
                    source_quote: 'Access tokens expire after 15 minutes.',
                    confidence: 0.9,
                  },
                ],
              }),
            },
          },
        ],
        usage: { total_tokens: 100 },
      })
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                decisions: [
                  {
                    statement: 'Access tokens expire after 15 minutes',
                    source_quote: 'Access tokens expire after 15 minutes.',
                    confidence: 0.9,
                  },
                  {
                    statement: 'Use PostgreSQL as primary database',
                    source_quote: 'We use PostgreSQL as our primary database.',
                    confidence: 0.92,
                  },
                ],
              }),
            },
          },
        ],
        usage: { total_tokens: 100 },
      });

    const outcome = await indexPage('p-big');
    expect(mockChat).toHaveBeenCalledTimes(2);
    expect(outcome).toEqual({ status: 'indexed', decisions: 2, rejected: 1 });
  });
});
