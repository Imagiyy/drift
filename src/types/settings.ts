export type CommentMode = 'comment' | 'panel-only';

export interface Settings {
  watchedSpaces: string[];
  minFindingConfidence: number;
  minDecisionConfidence: number;
  commentMode: CommentMode;
  extractModel: string;
  checkModel: string;
  staleTaskProjectKey: string;
}

export const DEFAULT_SETTINGS: Settings = {
  watchedSpaces: [],
  minFindingConfidence: 0.7,
  minDecisionConfidence: 0.5,
  commentMode: 'comment',
  extractModel: 'claude-haiku-5-5',
  checkModel: 'claude-sonnet-5-5',
  staleTaskProjectKey: '',
};
