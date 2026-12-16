/** Forge function entry points (referenced by `handler:` in manifest.yml). */
export {
  onLifecycle,
  onPageEvent,
  onIssueEvent,
  runMigrationsConsumer,
  indexPageConsumer,
  checkIssueConsumer,
} from './handlers/events';

export {
  findDecisions,
  checkChangeAction,
  checkIssueAction,
  indexSpace,
  dismissFinding,
  driftStatus,
} from './handlers/actions';
