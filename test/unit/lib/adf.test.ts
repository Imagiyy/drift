import { describe, expect, it } from 'vitest';
import { buildFindingsComment } from '../../../src/lib/adf';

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
