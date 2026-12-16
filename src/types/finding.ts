import type { Decision, DecisionWithSource } from './decision';

export type Verdict = 'conflict' | 'risk';
export type TargetType = 'jira' | 'bitbucket-pr' | 'change';
export type FindingStatus = 'open' | 'dismissed' | 'resolved';

export interface FindingRow {
  id: string;
  target_type: TargetType;
  target_id: string;
  decision_id: string;
  decision_statement: string;
  verdict: Verdict;
  explanation: string;
  suggestion: string;
  confidence: number;
  status: FindingStatus;
  resolved_by: string;
  created_at: string;
}

export interface Finding {
  findingId?: string;
  verdict: Verdict;
  confidence: number;
  explanation: string;
  suggestion?: string;
  decision: Decision;
}

export interface EnrichedFinding {
  decision_id: string;
  verdict: Verdict;
  explanation: string;
  suggestion: string;
  confidence: number;
  decision: DecisionWithSource;
}

export interface CheckOutcome {
  findings: EnrichedFinding[];
  considered: number;
  totalDecisions: number;
}

export type IssueCheckOutcome =
  | { status: 'skipped'; reason: string }
  | { status: 'clean'; considered: number }
  | { status: 'flagged'; posted: number; findings: Array<EnrichedFinding & { findingId: string }> };
