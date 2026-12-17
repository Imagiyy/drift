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

export interface PullRequestDiffFile {
  path: string;
  oldPath?: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  hunks: string[];
  lineCount: number;
  droppedReason?: 'lockfile' | 'generated' | 'binary' | 'truncated';
}

export interface ReducedDiff {
  text: string;
  files: PullRequestDiffFile[];
  keptFiles: string[];
  droppedFiles: Array<{ path: string; reason: string }>;
  truncated: boolean;
}
