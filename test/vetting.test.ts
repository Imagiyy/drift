import { describe, expect, it, vi } from 'vitest';

// Services import Forge SDKs at module load; they're unavailable outside the Forge runtime.
vi.mock('@forge/api', () => ({ default: {}, route: () => '', assumeTrustedRoute: () => '' }));
vi.mock('@forge/sql', () => ({ sql: {}, migrationRunner: {} }));
vi.mock('@forge/llm', () => ({ chat: vi.fn() }));
vi.mock('@forge/events', () => ({
  Queue: class {},
  InvocationError: class {},
  InvocationErrorCode: {},
}));

const { vetDecisions } = await import('../src/services/indexer');
const { selectCandidates, vetFindings } = await import('../src/services/checker');
const { buildFindingsComment } = await import('../src/lib/adf');
const { issueEventNeedsCheck } = await import('../src/handlers/events');

const decision = (id: string, statement: string) => ({
  id,
  page_id: 'p1',
  statement,
  rationale: '',
  scope: '',
  tags: '',
  source_quote: statement,
  confidence: 0.9,
  page_title: 'Architecture',
  page_url: 'https://x.atlassian.net/wiki/p1',
  owner_account_id: '',
});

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

describe('vetFindings', () => {
  const candidates = [decision('d1', 'Billing must never call ledger directly'), decision('d2', 'Use Postgres')];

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
    const all = [decision('a', 'x'), decision('b', 'y')];
    expect(selectCandidates('anything', all, new Map(), 5)).toHaveLength(2);
  });

  it('ranks and demotes frequently dismissed decisions', () => {
    const all = [
      decision('a', 'Billing service calls ledger through the event bus'),
      decision('b', 'Billing service calls ledger only via events'),
      ...Array.from({ length: 10 }, (_, i) => decision(`n${i}`, `Unrelated frontend convention ${i}`)),
    ];
    const picked = selectCandidates('billing ledger call', all, new Map([['a', 5]]), 2);
    expect(picked.map((d) => d.id)).toEqual(['b', 'a']);
  });
});

describe('buildFindingsComment', () => {
  it('produces a valid ADF doc with citations and finding ids', () => {
    const doc = buildFindingsComment([
      {
        verdict: 'conflict',
        decisionStatement: 'Billing must never call ledger directly',
        explanation: 'The issue proposes a direct REST call.',
        suggestion: 'Publish a LedgerEntryRequested event instead.',
        confidence: 0.86,
        pageTitle: 'ADR-007',
        pageUrl: 'https://x/wiki/adr7',
        sourceQuote: 'Billing must never call ledger directly',
        findingId: 'f-1',
      },
    ]) as { type: string; content: unknown[] };
    expect(doc.type).toBe('doc');
    const json = JSON.stringify(doc);
    expect(json).toContain('1 conflict');
    expect(json).toContain('"href":"https://x/wiki/adr7"');
    expect(json).toContain('f-1');
    expect(json).toContain('86% confidence');
  });
});

describe('issueEventNeedsCheck', () => {
  it('checks creations and relevant edits only', () => {
    expect(issueEventNeedsCheck({ eventType: 'avi:jira:created:issue', issue: { key: 'A-1' } })).toBe(true);
    expect(
      issueEventNeedsCheck({ eventType: 'avi:jira:updated:issue', issue: { key: 'A-1' }, changelog: { items: [{ field: 'status' }] } }),
    ).toBe(false);
    expect(
      issueEventNeedsCheck({ eventType: 'avi:jira:updated:issue', issue: { key: 'A-1' }, changelog: { items: [{ fieldId: 'description' }] } }),
    ).toBe(true);
  });
});
