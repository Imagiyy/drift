export interface PageEvent {
  eventType: string;
  content?: {
    id?: string;
    type?: string;
  };
}

export interface IssueEvent {
  eventType: string;
  issue?: {
    key?: string;
    fields?: {
      assignee?: {
        accountId?: string;
        accountType?: string;
        displayName?: string;
      } | null;
      status?: {
        name?: string;
        statusCategory?: {
          key?: string;
        };
      };
    };
  };
  changelog?: {
    items?: Array<{
      field?: string;
      fieldId?: string;
      from?: string;
      fromString?: string;
      to?: string;
      toString?: unknown;
    }>;
  };
}

export interface PullRequestEvent {
  eventType: string;
  timestamp?: string;
  selfGenerated?: boolean;
  workspace?: { uuid?: string; slug?: string };
  project?: { uuid?: string };
  repository?: { uuid?: string; slug?: string };
  pullrequest?: {
    id?: number;
    state?: string;
    title?: { value?: string } | string;
    description?: { raw?: string } | string;
    source?: {
      branch?: { name?: string };
      commit?: { hash?: string };
    };
    destination?: {
      branch?: { name?: string };
    };
    mergeCommit?: { hash?: string };
    links?: {
      html?: { href?: string };
    };
  };
}

export interface MergeCheckEvent {
  workspace?: { uuid?: string; slug?: string };
  repository?: { uuid?: string; slug?: string };
  pullrequest?: { id?: number };
  trigger?: { type?: 'on-code-pushed' | 'on-merge' | string };
}

export interface ActionContext {
  principal?: {
    accountId?: string;
  };
  accountId?: string;
}

export type ActionPayload = Record<string, unknown>;
