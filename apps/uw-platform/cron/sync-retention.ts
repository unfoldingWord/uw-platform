import { errorFields, type Logger } from '@uw/core/log';
import { hyperdriveDatabase, type DatabaseHandle } from '../database.ts';
import { pruneChanges } from '../sync/changes.ts';
import { CHANGE_LOG_DAYS } from '../sync/pull.ts';
import { pruneReplicas } from '../sync/replicas.ts';
import { cronLogger, type CronJob } from './job.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const REPLICA_IDLE_DAYS = 90;

async function released(database: DatabaseHandle, logger: Logger): Promise<void> {
  try {
    await database.release();
  } catch {
    logger.warn('database release failed', { outcome: 'release_failed' });
  }
}

export const pruneSyncJob: CronJob = async (env, deps) => {
  const logger = cronLogger(deps, 'cron sync retention');
  const database = hyperdriveDatabase(env);
  if (database === null) {
    logger.warn('sync retention skipped: no database', { outcome: 'database_not_configured' });
    return;
  }
  try {
    const now = deps.now().getTime();
    const changes = await pruneChanges(database.db, new Date(now - CHANGE_LOG_DAYS * DAY_MS));
    const replicas = await pruneReplicas(database.db, new Date(now - REPLICA_IDLE_DAYS * DAY_MS));
    logger.info('sync rows pruned', { outcome: 'pruned', changes, replicas });
  } catch (error) {
    logger.error('sync retention failed', { outcome: 'internal_error', ...errorFields(error) });
  } finally {
    await released(database, logger);
  }
};
