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
  };
  changelog?: {
    items?: Array<{
      field?: string;
      fieldId?: string;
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
