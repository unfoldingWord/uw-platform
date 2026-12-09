import { deleteTurnedOffAssistantsJob } from './assistant-deletion.ts';
import { expireAssistantProposalsJob } from './assistant-proposal-expiry.ts';
import { redactAssistantHistoryJob } from './assistant-retention.ts';
import { commsNightlyJob } from './comms.ts';
import { sweepGitHubJob } from './github-sweep.ts';
import type { CronJob } from './job.ts';
import { expireMeasureRawJob } from './measures.ts';
import { minuteJob } from './minute.ts';
import { expirePdfExportsJob } from './pdf-expiry.ts';
import { pruneRequestsJob } from './request-retention.ts';
import { pruneSyncJob } from './sync-retention.ts';
import { workspaceSuspensionsJob } from './workspace-suspensions.ts';

export const GITHUB_SWEEP_CRON = '17 3 * * *';
export const MINUTE_CRON = '* * * * *';
export const WORKSPACE_SUSPENSIONS_CRON = '41 * * * *';

const nightlyJob: CronJob = async (env, deps) => {
  await pruneRequestsJob(env, deps);
  await pruneSyncJob(env, deps);
  await expirePdfExportsJob(env, deps);
  await expireMeasureRawJob(env, deps);
  await sweepGitHubJob(env, deps);
  await deleteTurnedOffAssistantsJob(env, deps);
  await redactAssistantHistoryJob(env, deps);
  await expireAssistantProposalsJob(env, deps);
  await commsNightlyJob(env, deps);
};

export const cronJobs: ReadonlyMap<string, CronJob> = new Map([
  [GITHUB_SWEEP_CRON, nightlyJob],
  [MINUTE_CRON, minuteJob],
  [WORKSPACE_SUSPENSIONS_CRON, workspaceSuspensionsJob],
]);
