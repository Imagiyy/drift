import { describe, expect, it } from 'vitest';
import { PR_COMMENT_MARKER, buildPrFindingsMarkdown } from '../../../src/lib/markdown';

describe('buildPrFindingsMarkdown', () => {
  it('formats conflicts, quotes, links, and finding IDs in Bitbucket Markdown', () => {
    const md = buildPrFindingsMarkdown([
      {
        verdict: 'conflict',
        decisionStatement: 'Billing must never call Ledger directly',
        explanation: 'Calling Ledger over HTTP violates the event-bus isolation rule.',
        suggestion: 'Publish a ledger.commands.v1 event instead.',
        confidence: 0.94,
        pageTitle: 'ADR-004: Billing and Ledger',
        pageUrl: 'https://site.atlassian.net/wiki/pages/4',
        sourceQuote: 'The Billing service must never call the Ledger service directly over HTTP or gRPC.',
        findingId: 'find-123',
      },
      {
        verdict: 'risk',
        decisionStatement: 'Use integer minor units for currency',
        explanation: 'Check rounding precision.',
        suggestion: '',
        confidence: 0.72,
        pageTitle: 'API guidelines',
        pageUrl: '',
        sourceQuote: '',
        findingId: 'find-456',
      },
    ]);

    expect(md).toContain(PR_COMMENT_MARKER);
    expect(md).toContain('### Drift — 1 decision conflict, 1 risk');
    expect(md).toContain('**CONFLICT** (94% confidence)');
    expect(md).toContain('> The Billing service must never call the Ledger service directly over HTTP or gRPC.');
    expect(md).toContain('[ADR-004: Billing and Ledger](https://site.atlassian.net/wiki/pages/4)');
    expect(md).toContain('Source: API guidelines · Finding ID: `find-456`');
  });
});

