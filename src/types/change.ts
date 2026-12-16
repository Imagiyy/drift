export type ChangeKind = 'jira-issue' | 'diff' | 'plan';

export interface ChangeInput {
  kind: ChangeKind;
  text: string;
  metadata?: {
    issueKey?: string;
    repoSlug?: string;
    prId?: string;
    paths?: string[];
  };
}
