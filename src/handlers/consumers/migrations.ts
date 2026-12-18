import type { InvocationError } from '@forge/events';
import { runMigrations } from '../../db/schema';
import { errMessage, log } from '../../lib/log';
import { retryFor } from './retry';

export async function runMigrationsConsumer(): Promise<InvocationError | void> {
  try {
    await runMigrations();
  } catch (e) {
    log.error('consumer.migrations.failed', { error: errMessage(e) });
    return retryFor(e);
  }
}
