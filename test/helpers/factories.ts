import type { DecisionWithSource } from '../../src/types/decision';
import type { IssueEvent, PageEvent } from '../../src/types/events';
import type { FindingRow } from '../../src/types/finding';

export function makeDecision(
  overrides: Partial<DecisionWithSource> & { id?: string; statement?: string } = {},
): DecisionWithSource {
  const statement = overrides.statement ?? 'Billing must never call ledger directly';
  return {
    id: overrides.id ?? 'd-1',
    page_id: overrides.page_id ?? 'p-1',
    statement,
    rationale: overrides.rationale ?? '',
    scope: overrides.scope ?? '',
    tags: overrides.tags ?? '',
    source_quote: overrides.source_quote ?? statement,
    confidence: overrides.confidence ?? 0.9,
    page_title: overrides.page_title ?? 'Architecture',
    page_url: overrides.page_url ?? 'https://x.atlassian.net/wiki/p1',
    space_key: overrides.space_key,
    owner_account_id: overrides.owner_account_id ?? '',
    status: overrides.status,
    stale_reason: overrides.stale_reason,
    stale_since: overrides.stale_since,
    source_kind: overrides.source_kind,
    superseded_by: overrides.superseded_by,
    team_id: overrides.team_id,
    owner_team_name: overrides.owner_team_name,
  };
}

export function makeFinding(overrides: Partial<FindingRow> = {}): FindingRow {
  return {
    id: overrides.id ?? 'f-1',
    target_type: overrides.target_type ?? 'jira',
    target_id: overrides.target_id ?? 'PAY-1',
    decision_id: overrides.decision_id ?? 'd-1',
    decision_statement: overrides.decision_statement ?? 'Billing must never call ledger directly',
    verdict: overrides.verdict ?? 'conflict',
    explanation: overrides.explanation ?? 'The issue proposes a direct REST call.',
    suggestion: overrides.suggestion ?? 'Publish a LedgerEntryRequested event instead.',
    confidence: overrides.confidence ?? 0.86,
    status: overrides.status ?? 'open',
    resolved_by: overrides.resolved_by ?? '',
    context: overrides.context ?? null,
    created_at: overrides.created_at ?? '2026-12-16 00:00:00',
  };
}

export function makeEvent(kind: 'page', overrides?: Partial<PageEvent>): PageEvent;
export function makeEvent(kind: 'issue', overrides?: Partial<IssueEvent>): IssueEvent;
export function makeEvent(
  kind: 'page' | 'issue',
  overrides: Partial<PageEvent> | Partial<IssueEvent> = {},
): PageEvent | IssueEvent {
  if (kind === 'page') {
    const o = overrides as Partial<PageEvent>;
    return {
      eventType: o.eventType ?? 'avi:confluence:updated:page',
      content: o.content ?? { id: 'p-1', type: 'page' },
    };
  }
  const o = overrides as Partial<IssueEvent>;
  return {
    eventType: o.eventType ?? 'avi:jira:created:issue',
    issue: o.issue ?? { key: 'PAY-1' },
    changelog: o.changelog,
  };
}
