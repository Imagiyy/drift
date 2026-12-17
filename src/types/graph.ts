export interface Owner {
  accountId: string;
  displayName?: string;
}

export interface Team {
  id: string;
  name: string;
}

export type EntityKind = 'page' | 'issue' | 'pr' | 'repo' | 'team' | 'user';

export interface EntityRef {
  kind: EntityKind;
  id: string;
  title?: string;
  url?: string;
}

export interface Link {
  from: EntityRef;
  to: EntityRef;
  relation: string;
  source?: 'twg' | 'rest' | 'derived';
}

export interface OwnershipInfo {
  pageId: string;
  owner?: Owner;
  team?: Team;
  source: 'twg' | 'rest' | 'cache';
}

export interface WhyChain {
  target: string;
  nodes: EntityRef[];
  links: Link[];
  decisions: Array<{
    id: string;
    statement: string;
    rationale: string;
    quote: string;
    status: string;
    pageId: string;
    pageTitle: string;
    pageUrl: string;
    ownerName?: string;
    ownerAccountId?: string;
    teamName?: string;
  }>;
  summary: string;
}
