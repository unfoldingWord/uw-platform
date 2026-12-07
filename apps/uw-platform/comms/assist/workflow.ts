import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { z } from 'zod';
import type { Bindings } from '../../env.ts';
import { hyperdriveDatabase } from '../../database.ts';
import { engineConfigOf } from '../../engines/config.ts';
import { engineRegistryOf } from '../../engines/registry.ts';
import { systemClock } from '../../ports/clock.ts';
import { platformModelEngine, spendNotWired } from '../../ports/model-engine.ts';
import { notifierOf } from '../../ports/notifier.ts';
import { withSecrets } from '../../secrets.ts';
import { runMeetingAssist, type AssistDeps, type AssistStep } from './run.ts';

const startSchema = z.object({
  meetingPageId: z.uuid(),
  requesterId: z.uuid(),
  want: z.enum(['links', 'tasks', 'both']),
  requestId: z.uuid(),
  traceId: z.uuid(),
});

type MeetingAssistStart = z.infer<typeof startSchema>;

const BUDGET = {
  retries: { limit: 2, delay: '30 seconds', backoff: 'exponential' },
  timeout: '5 minutes',
} as const;

function assistStep(step: WorkflowStep): AssistStep {
  return async <T>(name: string, work: () => Promise<T>): Promise<T> => {
    const text = await step.do<string>(name, BUDGET, async () => JSON.stringify(await work()));
    const value: unknown = JSON.parse(text);
    return value as T;
  };
}

function engineOf(env: Bindings): AssistDeps['engine'] {
  const config = engineConfigOf(env, fetch.bind(globalThis));
  return platformModelEngine(engineRegistryOf(config), spendNotWired);
}

export class MeetingAssistRun extends WorkflowEntrypoint<Bindings, MeetingAssistStart> {
  override async run(
    event: Readonly<WorkflowEvent<MeetingAssistStart>>,
    step: WorkflowStep,
  ): Promise<string> {
    const start = startSchema.parse(event.payload);
    const env = await withSecrets(this.env);
    const database = hyperdriveDatabase(env);
    if (database === null) return 'database_not_configured';
    try {
      const notifier = notifierOf(env, database, (line) => console.log(line));
      const deps: AssistDeps = {
        db: database.db,
        engine: engineOf(env),
        announce: (notice) => notifier.announce(notice),
        now: () => systemClock.now(),
        newId: () => crypto.randomUUID(),
        traceId: start.traceId,
      };
      return await runMeetingAssist(deps, start, assistStep(step));
    } finally {
      await database.release();
    }
  }
}
