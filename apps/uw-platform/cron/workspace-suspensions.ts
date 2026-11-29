import { errorFields, type Logger } from '@uw/core/log';
import { systemPrincipal } from '@uw/core/principal';
import { suspendedInWorkspace } from '@uw/harness';
import { workspaceSideOf } from '../assistants/provisioning/deps.ts';
import type { WorkspaceSide } from '../assistants/provisioning/types.ts';
import { hyperdriveDatabase, type DatabaseHandle } from '../database.ts';
import type { Bindings } from '../env.ts';
import { activePeople } from '../people/directory.ts';
import { deactivateSuspended, type SuspensionOutcome } from '../people/workspace-suspension.ts';
import { cronLogger, type CronDeps, type CronJob } from './job.ts';

const STEP = 'workspace-suspensions';
const SUSPENSION_LIMIT = 25;

async function released(database: DatabaseHandle, logger: Logger): Promise<void> {
  try {
    await database.release();
  } catch {
    logger.warn('database release failed', { outcome: 'release_failed' });
  }
}

async function sweepWith(
  database: DatabaseHandle,
  side: WorkspaceSide,
  deps: CronDeps,
  logger: Logger,
): Promise<void> {
  const listed = await side.directory.suspendedUsers(side.domain);
  if (!listed.ok) {
    logger.warn('workspace suspensions unread', {
      step: STEP,
      outcome: 'directory_unavailable',
      failure: listed.failure,
    });
    return;
  }
  const scope = { domain: side.domain, assistantUnit: side.unit };
  const active = await activePeople(database.db);
  const chosen = suspendedInWorkspace(scope, listed.value, active).slice(0, SUSPENSION_LIMIT);
  const counts: Record<SuspensionOutcome, number> = {
    deactivated: 0,
    not_active: 0,
    last_org_admin: 0,
  };
  for (const person of chosen) {
    const stamp = { actor: systemPrincipal(), traceId: deps.newId(), at: deps.now() };
    counts[await deactivateSuspended(database.db, person.personId, stamp)] += 1;
  }
  logger.info('workspace suspensions swept', {
    step: STEP,
    outcome: 'workspace_suspensions_swept',
    suspended: listed.value.length,
    ...counts,
  });
}

function sideOf(env: Bindings, database: DatabaseHandle, deps: CronDeps): WorkspaceSide | null {
  return workspaceSideOf({ env, database, fetch: deps.fetch, clock: { now: deps.now } });
}

export const workspaceSuspensionsJob: CronJob = async (env, deps) => {
  const logger = cronLogger(deps, 'cron workspace suspensions');
  const database = hyperdriveDatabase(env);
  if (database === null) {
    logger.warn('workspace suspensions skipped: no database', {
      step: STEP,
      outcome: 'database_not_configured',
    });
    return;
  }
  try {
    const side = sideOf(env, database, deps);
    if (side === null) {
      logger.warn('workspace suspensions skipped', {
        step: STEP,
        outcome: 'workspace_not_configured',
      });
      return;
    }
    await sweepWith(database, side, deps, logger);
  } catch (error) {
    logger.error('workspace suspensions failed', {
      step: STEP,
      outcome: 'internal_error',
      ...errorFields(error),
    });
  } finally {
    await released(database, logger);
  }
};
