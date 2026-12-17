export type DecisionStatus = 'active' | 'possibly_stale' | 'superseded';
export type DecisionSourceKind = 'confluence' | 'repo';

export interface DecisionSource {
  title: string;
  url: string;
}

export interface PageRow {
  page_id: string;
  title: string;
  space_key: string;
  version: number;
  content_hash: string;
  url: string;
  owner_account_id: string;
  team_id?: string;
  owner_team_name?: string;
  decision_count: number;
  indexed_at: string;
}

export interface DecisionRow {
  id: string;
  page_id: string;
  statement: string;
  rationale: string;
  scope: string;
  tags: string;
  source_quote: string;
  confidence: number;
  status?: DecisionStatus;
  stale_reason?: string | null;
  stale_since?: string | null;
  source_kind?: DecisionSourceKind;
  superseded_by?: string | null;
}

export interface DecisionWithSource extends DecisionRow {
  page_title: string;
  page_url: string;
  space_key?: string;
  owner_account_id: string;
  team_id?: string;
  owner_team_name?: string;
}

export interface NewDecision {
  statement: string;
  rationale: string;
  scope: string;
  tags: string[];
  source_quote: string;
  confidence: number;
  status?: DecisionStatus;
  stale_reason?: string | null;
  stale_since?: string | null;
  source_kind?: DecisionSourceKind;
  superseded_by?: string | null;
}

export interface Decision {
  id: string;
  decision: string;
  rationale?: string;
  scope?: string;
  quote: string;
  source: DecisionSource;
  ownerAccountId?: string;
  status?: DecisionStatus;
  sourceKind?: DecisionSourceKind;
  supersededBy?: string;
}

export interface PromptDecision {
  id: string;
  statement: string;
  scope: string;
  rationale: string;
  pageTitle: string;
}

export type IndexOutcome =
  | { status: 'indexed'; decisions: number; rejected: number }
  | { status: 'unchanged' }
  | { status: 'removed' }
  | { status: 'empty' };
