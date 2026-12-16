import { runMigrations } from '../../db/schema';

export async function runMigrationsConsumer(): Promise<void> {
  await runMigrations();
}
