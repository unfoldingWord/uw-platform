import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { z } from 'zod';
import type { Bindings } from '../../env.ts';
import { hyperdriveDatabase } from '../../database.ts';
import { systemClock } from '../../ports/clock.ts';
import { notifierOf } from '../../ports/notifier.ts';
import { withSecrets } from '../../secrets.ts';
import { systemTimers } from '../../timers.ts';
import { bucketRecordings } from '../recordings/bucket.ts';
import { zoomRecordings } from '../zoom/client.ts';
import { zoomConfigOf } from '../zoom/config.ts';
import { runMeetingArtifacts, type ArtifactsDeps, type ArtifactsStep } from './artifacts.ts';

const startSchema = z.object({
  zoomMeetingUuid: z.string().min(1).max(200),
  meetingPageId: z.uuid().nullable(),
  traceId: z.uuid(),
});

type MeetingArtifactsStart = z.infer<typeof startSchema>;

const BUDGETS = {
  record: {
    retries: { limit: 3, delay: '10 seconds', backoff: 'exponential' },
    timeout: '2 minutes',
  },
  copy: { retries: { limit: 3, delay: '1 minute', backoff: 'exponential' }, timeout: '30 minutes' },
} as const;

function artifactsStep(step: WorkflowStep): ArtifactsStep {
  return async <T>(name: string, work: () => Promise<T>, kind: 'record' | 'copy'): Promise<T> => {
    const text = await step.do<string>(
      name,
      kind === 'copy' ? BUDGETS.copy : BUDGETS.record,
      async () => JSON.stringify(await work()),
    );
    const value: unknown = JSON.parse(text);
    return value as T;
  };
}

function depsOf(
  env: Bindings,
  db: ArtifactsDeps['db'],
  traceId: string,
  announce: ArtifactsDeps['announce'],
): ArtifactsDeps {
  const config = zoomConfigOf(env);
  const outbound = {
    fetcher: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
    timers: systemTimers,
  };
  return {
    db,
    zoom: config === null ? null : zoomRecordings(config, outbound),
    store: env.FILES === undefined ? null : bucketRecordings(env.FILES),
    announce,
    now: () => systemClock.now(),
    newId: () => crypto.randomUUID(),
    traceId,
  };
}

export class MeetingArtifactsRun extends WorkflowEntrypoint<Bindings, MeetingArtifactsStart> {
  override async run(
    event: Readonly<WorkflowEvent<MeetingArtifactsStart>>,
    step: WorkflowStep,
  ): Promise<string> {
    const start = startSchema.parse(event.payload);
    const env = await withSecrets(this.env);
    const database = hyperdriveDatabase(env);
    if (database === null) return 'database_not_configured';
    try {
      const notifier = notifierOf(env, database, (line) => console.log(line));
      const deps = depsOf(env, database.db, start.traceId, (notice) => notifier.announce(notice));
      return await runMeetingArtifacts(deps, start, artifactsStep(step));
    } finally {
      await database.release();
    }
  }
}
