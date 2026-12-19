import type { ADFEntity } from '@atlaskit/adf-utils/types';
import { validator } from '@atlaskit/adf-utils/validator';
import { describe, expect, it } from 'vitest';
import { buildContextBriefComment, buildDoneConflictPromptComment, buildFindingsComment } from '../../../src/lib/adf';

const validateAdf = validator();

describe('ADF comment builders', () => {
  it('buildFindingsComment produces schema-valid ADF with citations and finding ids', () => {
    const doc = buildFindingsComment([
      {
        verdict: 'conflict',
        decisionStatement: 'Billing must never call ledger directly',
        explanation: 'The issue proposes a direct REST call.',
        suggestion: 'Publish a LedgerEntryRequested event instead.',
        confidence: 0.86,
        pageTitle: 'ADR-007',
        pageUrl: 'https://x.atlassian.net/wiki/adr7',
        sourceQuote: 'Billing must never call ledger directly',
        findingId: 'f-1',
      },
    ]) as { type: string; content: unknown[] };

    expect(() => validateAdf(doc as unknown as ADFEntity)).not.toThrow();
    expect(doc.type).toBe('doc');
    const json = JSON.stringify(doc);
    expect(json).toContain('1 conflict');
    expect(json).toContain('"href":"https://x.atlassian.net/wiki/adr7"');
    expect(json).toContain('f-1');
    expect(json).toContain('86% confidence');
  });

  it('drops non-http(s) URLs and guards empty text nodes so Jira never rejects ADF', () => {
    const doc = buildFindingsComment([
      {
        verdict: 'risk',
        decisionStatement: 'Safe URL check',
        explanation: 'Validates href scheme before attaching a link mark.',
        suggestion: '',
        confidence: 0.75,
        pageTitle: 'ADR-009',
        pageUrl: '/wiki/spaces/ENG/pages/123',
        sourceQuote: '',
        findingId: 'f-url',
      },
    ]);
    expect(() => validateAdf(doc as unknown as ADFEntity)).not.toThrow();
    expect(JSON.stringify(doc)).not.toContain('"type":"link"');
    expect(JSON.stringify(doc)).not.toContain('"text":""');
  });

  it('buildContextBriefComment and buildDoneConflictPromptComment produce schema-valid ADF', () => {
    const briefDoc = buildContextBriefComment({
      issueKey: 'PAY-10',
      summary: 'Use Kafka events between Billing and Ledger.',
      conflicts: [{ verdict: 'risk', statement: 'No direct REST calls', explanation: 'Mentions REST.' }],
      decisions: [
        {
          statement: 'Billing communicates via Kafka',
          relevance: 'Applies directly',
          pageTitle: 'ADR-004',
          pageUrl: 'https://x.atlassian.net/wiki/adr4',
          ownerAccountId: 'acc-1',
          ownerName: 'Priya Nair',
        },
        {
          statement: 'Fallback owner id shown if display name missing',
          relevance: 'Secondary context',
          pageTitle: 'ADR-005',
          pageUrl: 'https://x.atlassian.net/wiki/adr5',
          ownerAccountId: 'acc-2',
        },
      ],
      openQuestions: ['Which topic version?'],
      recommendedActions: ['Publish to ledger.commands.v1'],
    });
    expect(() => validateAdf(briefDoc as unknown as ADFEntity)).not.toThrow();
    const briefJson = JSON.stringify(briefDoc);
    expect(briefJson).toContain('Priya Nair');
    expect(briefJson).not.toContain('acc-1');
    expect(briefJson).toContain('acc-2');

    const doneDoc = buildDoneConflictPromptComment('PAY-3', [
      {
        decisionStatement: 'Access tokens expire after 15 minutes',
        pageTitle: 'Security standards',
        pageUrl: 'https://x.atlassian.net/wiki/sec',
        findingId: 'f-2',
      },
    ]);
    expect(() => validateAdf(doneDoc as unknown as ADFEntity)).not.toThrow();
  });
});
