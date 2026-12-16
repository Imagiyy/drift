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
}
