import { Queue } from '@forge/events';
import { CONFIG } from '../../config';

const migrationQueue = new Queue({ key: CONFIG.queues.migrations });

export async function onLifecycle(): Promise<void> {
  await migrationQueue.push({ body: {} });
}
