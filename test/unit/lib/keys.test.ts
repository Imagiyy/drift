import { describe, expect, it } from 'vitest';
import { extractJiraKeys } from '../../../src/lib/keys';

describe('extractJiraKeys', () => {
  it('extracts deduplicated Jira keys from branch, title, and commits while skipping technical prefixes', () => {
    const keys = extractJiraKeys([
      'feat/pay-12-billing-http-client',
      'PAY-12: Fix UTF-8 and ADR-004 handling for pay-19 and OPS_2-7',
      'Follows ISO-4217 and SHA-256 specs',
    ]);
    expect(keys).toEqual(['PAY-12', 'PAY-19', 'OPS_2-7']);
  });

  it('filters to allowedProjects when provided', () => {
    const keys = extractJiraKeys(['feat/PAY-3 and ENG-99 and ADR-001'], ['pay']);
    expect(keys).toEqual(['PAY-3']);
  });
});

