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
  workspace?: { uuid?: string; slug?: string };
  repository?: { uuid?: string; slug?: string };
  pullrequest?: {
    id?: number;
    state?: string;
    title?: { value?: string };
  };
}

export interface ActionContext {
  principal?: {
    accountId?: string;
  };
  accountId?: string;
}

export type ActionPayload = Record<string, unknown>;
