/**
 * Central tuning knobs. Kept in one place so behaviour is easy to reason about
 * and easy to change during demos.
 */
export const CONFIG = {
  models: {
    /** Cheap + fast: turning Confluence pages into decision records. */
    extract: 'claude-haiku-5-5',
    /** Stronger reasoning: deciding whether a change contradicts a decision. */
    check: 'claude-sonnet-5-5',
  },
  /** Max characters of a page we send for extraction (protects the token budget). */
  maxPageChars: 60_000,
  /** Max characters of a change (issue text or diff) we send for checking. */
  maxChangeChars: 40_000,
  /** How many ranked candidate decisions we give the checker. */
  candidateDecisions: 20,
  /** Findings below this confidence are never surfaced to humans. */
  minFindingConfidence: 0.7,
  /** Decisions below this confidence are not stored. */
  minDecisionConfidence: 0.5,
  /** Ignore issues whose text is too short to say anything meaningful. */
  minIssueTextChars: 40,
  /** Max changed files kept verbatim before summarising remaining PR files. */
  maxPrDiffFiles: 25,
  /** Max total lines kept in reduced PR diffs before capping. */
  maxPrDiffLines: 1200,
  /** TTL for cached Teamwork Graph / REST relationship and ownership links (24 hours). */
  linkCacheTtlSeconds: 86_400,
  /** Minimum confidence for flagging a decision as possibly stale. */
  minStaleConfidence: 0.75,
  queues: {
    migrations: 'drift-migrations',
    index: 'drift-index',
    check: 'drift-check',
    brief: 'drift-brief',
    pr: 'drift-pr',
    stale: 'drift-stale',
  },
} as const;
