import { errorFields, type Logger } from '@uw/core/log';
import { hyperdriveDatabase, type DatabaseHandle } from '../database.ts';
import type { Bindings } from '../env.ts';
import { calendarApi, type CalendarApi } from '../comms/calendar/client.ts';
import { calendarConfigOf } from '../comms/calendar/config.ts';
import {
  fullCalendarResync,
  syncDirtyCalendars,
  type CalendarSyncDeps,
} from '../comms/calendar/sync.ts';
import { renewCalendarWatches, type WatchDeps } from '../comms/calendar/watch.ts';
import { chatDirectory } from '../comms/chat/directory.ts';
import { checkMappedChannels } from '../comms/chat/drift.ts';
import { unmatchedZoomUuids } from '../comms/meetings/recordings.ts';
import { zulipConfigOf } from '../notify/zulip/config.ts';
import { systemTimers } from '../timers.ts';
import { cronLogger, type CronDeps, type CronJob } from './job.ts';

const REJOIN_LIMIT = 20;

function calendarOf(env: Bindings, deps: CronDeps): CalendarApi | null {
  const config = calendarConfigOf(env);
  if (config === null) return null;
  return calendarApi(config.serviceAccount, {
    fetcher: deps.fetch,
    timers: systemTimers,
    now: deps.now,
  });
}

function syncDeps(database: DatabaseHandle, env: Bindings, deps: CronDeps): CalendarSyncDeps {
  return {
    db: database.db,
    calendar: calendarOf(env, deps),
    appOrigin: env.APP_ORIGIN ?? null,
    now: deps.now,
    newId: deps.newId,
    traceId: deps.newId(),
  };
}

function watchDeps(database: DatabaseHandle, env: Bindings, deps: CronDeps): WatchDeps {
  return {
    db: database.db,
    calendar: calendarOf(env, deps),
    watchToken: calendarConfigOf(env)?.watchToken ?? null,
    pushAddress: env.GOOGLE_CALENDAR_PUSH_URL ?? null,
    now: deps.now,
    newId: deps.newId,
  };
}

export async function syncCalendarsStep(
  database: DatabaseHandle,
  env: Bindings,
  deps: CronDeps,
  logger: Logger,
): Promise<void> {
  const tally = await syncDirtyCalendars(syncDeps(database, env, deps));
  logger.info('dirty calendars synced', {
    step: 'calendars',
    outcome: 'calendars_synced',
    ...tally,
  });
}

async function rejoinUnmatchedRecordings(
  database: DatabaseHandle,
  env: Bindings,
  deps: CronDeps,
): Promise<number | 'not_wired'> {
  const binding = env.MEETING_ARTIFACTS;
  if (binding === undefined) return 'not_wired';
  const uuids = await unmatchedZoomUuids(database.db, REJOIN_LIMIT);
  for (const zoomMeetingUuid of uuids) {
    const params = { zoomMeetingUuid, meetingPageId: null, traceId: deps.newId() };
    await binding.create({ id: deps.newId(), params });
  }
  return uuids.length;
}

async function checkChannels(database: DatabaseHandle, env: Bindings, deps: CronDeps) {
  const config = zulipConfigOf(env);
  const outbound = { fetcher: deps.fetch, timers: systemTimers };
  const directory = config === null ? null : chatDirectory(config, outbound);
  const checks = await checkMappedChannels(database.db, {
    config,
    directory,
    newId: deps.newId,
    at: deps.now(),
  });
  return checks.length;
}

type NightlyStep = (database: DatabaseHandle, env: Bindings, deps: CronDeps) => Promise<unknown>;

const nightlySteps: ReadonlyMap<string, NightlyStep> = new Map<string, NightlyStep>([
  ['renew_watches', (database, env, deps) => renewCalendarWatches(watchDeps(database, env, deps))],
  ['full_resync', (database, env, deps) => fullCalendarResync(syncDeps(database, env, deps))],
  ['rejoin_recordings', rejoinUnmatchedRecordings],
  ['check_channels', checkChannels],
]);

async function nightlyWith(
  database: DatabaseHandle,
  env: Bindings,
  deps: CronDeps,
  logger: Logger,
) {
  for (const [step, work] of nightlySteps) {
    try {
      const result = await work(database, env, deps);
      logger.info('comms nightly step finished', {
        step,
        outcome: 'finished',
        result: JSON.stringify(result),
      });
    } catch (error) {
      logger.error('comms nightly step failed', {
        step,
        outcome: 'internal_error',
        ...errorFields(error),
      });
    }
  }
}

export const commsNightlyJob: CronJob = async (env, deps) => {
  const logger = cronLogger(deps, 'cron comms nightly');
  const database = hyperdriveDatabase(env);
  if (database === null) {
    logger.warn('comms nightly skipped: no database', { outcome: 'database_not_configured' });
    return;
  }
  try {
    await nightlyWith(database, env, deps, logger);
  } finally {
    try {
      await database.release();
    } catch {
      logger.warn('database release failed', { outcome: 'release_failed' });
    }
  }
};
