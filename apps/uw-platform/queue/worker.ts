import type { IngestSource } from '@uw/contracts';
import { createLogger, type Logger, type LogSink } from '@uw/core/log';
import { calendarIngestHandler } from '../comms/calendar/inbound.ts';
import { zoomRecordings } from '../comms/zoom/client.ts';
import { zoomConfigOf } from '../comms/zoom/config.ts';
import { zoomIngestHandler, type ZoomIngestDeps } from '../comms/zoom/inbound.ts';
import { commitOf, type Bindings } from '../env.ts';
import { hyperdriveDatabase, type DatabaseHandle } from '../database.ts';
import { githubAppOf } from '../github/app-config.ts';
import { githubClient, type GitHubClient } from '../github/deps.ts';
import { githubIngestHandler } from '../github/ingest.ts';
import { platformGitHubTransport } from '../github/transport.ts';
import { hubWiring, platformKernel } from '../kernel.ts';
import { systemClock } from '../ports/clock.ts';
import { hubOf } from '../ports/hub.ts';
import { directMessagesOf } from '../assistants/direct-messages.ts';
import { turnStarterOf } from '../assistants/turn/start.ts';
import { assistantDmHandler } from '../assistants/zulip/inbound.ts';
import { notifierOf } from '../ports/notifier.ts';
import { zulipConfigOf } from '../notify/zulip/config.ts';
import { zulipIngestHandler } from '../notify/zulip/inbound.ts';
import { withSecrets, type WorkerEnv } from '../secrets.ts';
import { systemTimers } from '../timers.ts';
import { unitHub, type UnitHub } from '../unit-hub.ts';
import {
  batchTraceId,
  consumeBatch,
  notWiredHandlers,
  QUEUE_ROUTE,
  type IngestHandler,
} from './consumer.ts';
import { postgresWatermarks } from './watermarks.ts';

function clientOf(env: Bindings, now: () => Date): GitHubClient | null {
  const config = githubAppOf(env);
  if (config === null) return null;
  return githubClient(config, platformGitHubTransport(now));
}

function zoomDeps(database: DatabaseHandle, env: Bindings, now: () => Date): ZoomIngestDeps {
  const config = zoomConfigOf(env);
  const outbound = {
    fetcher: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
    timers: systemTimers,
  };
  return {
    db: database.db,
    zoom: config === null ? null : zoomRecordings(config, outbound),
    artifacts: env.MEETING_ARTIFACTS ?? null,
    now,
    newId: () => crypto.randomUUID(),
  };
}

type HandlerHost = { readonly unit: UnitHub; readonly sink: LogSink; readonly now: () => Date };

function handlersFor(database: DatabaseHandle | null, env: Bindings, host: HandlerHost) {
  if (database === null) return notWiredHandlers;
  const { unit, sink, now } = host;
  const client = clientOf(env, now);
  const notifier = notifierOf(env, database, sink);
  const directMessages = directMessagesOf({ env, database, fetch: fetch.bind(globalThis) });
  const kernel = platformKernel(
    database,
    systemClock,
    hubWiring(unit.hub, { notifier, directMessages }),
  );
  return new Map<IngestSource, IngestHandler>([
    ['github', githubIngestHandler({ db: database.db, kernel, client, now })],
    [
      'zulip',
      zulipIngestHandler({ db: database.db, kernel, config: zulipConfigOf(env), notifier, now }),
    ],
    [
      'zulip-assistant',
      assistantDmHandler({
        db: database.db,
        kernel,
        now,
        startTurn: turnStarterOf(env.ASSISTANT_TURN),
      }),
    ],
    ['zoom', zoomIngestHandler(zoomDeps(database, env, now))],
    ['google_calendar', calendarIngestHandler({ db: database.db, now })],
  ]);
}

function hubLogger(env: Bindings, sink: LogSink, batch: MessageBatch<unknown>): Logger {
  const traceId = batchTraceId(batch.messages, () => crypto.randomUUID());
  return createLogger(
    { traceId, commit: commitOf(env), route: QUEUE_ROUTE, principal: null },
    sink,
  );
}

export async function consumeIngestBatch(
  batch: MessageBatch<unknown>,
  bound: WorkerEnv,
): Promise<void> {
  const env = await withSecrets(bound);
  const database = hyperdriveDatabase(env);
  const now = () => new Date();
  const sink = (line: string) => console.log(line);
  const unit = unitHub(hubOf(env, hubLogger(env, sink, batch)));
  try {
    await consumeBatch(batch.messages, {
      handlers: handlersFor(database, env, { unit, sink, now }),
      deadLetter: env.INGEST_DLQ ?? null,
      watermarks: database ? postgresWatermarks(database.db) : null,
      sink,
      commit: commitOf(env),
      newId: () => crypto.randomUUID(),
      now,
    });
  } finally {
    await unit.flush();
    await database?.release();
  }
}
