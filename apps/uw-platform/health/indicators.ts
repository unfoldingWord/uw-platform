import type { HealthIndicator, HealthReport, OverallStatus } from '@uw/contracts';
import { secretsHealth } from '@uw/core/platform-secrets';
import type { Executor } from '@uw/db/client';
import { oldestDeliveryReceivedAfter } from '@uw/uw-ingest/deliveries/backlog';
import type { DatabaseHandle } from '../database.ts';
import { commitOf, type Bindings } from '../env.ts';
import { platformKernel } from '../kernel.ts';
import { INGEST_QUEUE_KEY } from '../queue/consumer.ts';
import { readWatermark, type Watermark } from '../queue/watermarks.ts';
import type { Timers } from '../timers.ts';
import type { HubHealth } from './hub.ts';
import { commsIndicators } from './comms-indicators.ts';

const DATABASE_AMBER_MS = 500;
export const DATABASE_TIMEOUT_MS = 2000;
const QUEUE_AMBER_SECONDS = 60;
const QUEUE_RED_SECONDS = 300;
const ENQUEUE_GRACE_MS = 30_000;

const MS_PER_SECOND = 1000;

function commitIndicator(commit: string): HealthIndicator {
  return { name: 'commit', status: 'ok', detail: commit };
}

async function withTimeout<T>(work: Promise<T>, timers: Timers): Promise<T> {
  const cancel = new AbortController();
  const timeout = timers.after(DATABASE_TIMEOUT_MS, cancel.signal).then((): never => {
    throw new Error('timeout');
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    cancel.abort();
  }
}

type Probe = {
  readonly clock: () => number;
  readonly timers: Timers;
  readonly hubHealth: HubHealth;
};

async function databaseIndicator(
  handle: Pick<DatabaseHandle, 'ping'> | null,
  probe: Probe,
): Promise<HealthIndicator> {
  const { clock, timers } = probe;
  if (!handle)
    return { name: 'database', status: 'not_configured', detail: 'no Hyperdrive binding' };
  const started = clock();
  try {
    await withTimeout(handle.ping(), timers);
  } catch {
    return { name: 'database', status: 'red', detail: 'unreachable' };
  }
  const elapsed = clock() - started;
  const status = elapsed < DATABASE_AMBER_MS ? 'ok' : 'amber';
  return { name: 'database', status, detail: `reachable in ${elapsed} ms` };
}

function lagStatus(seconds: number): 'ok' | 'amber' | 'red' {
  if (seconds < QUEUE_AMBER_SECONDS) return 'ok';
  return seconds < QUEUE_RED_SECONDS ? 'amber' : 'red';
}

export type QueueProgress = {
  readonly watermark: Watermark | null;
  readonly oldestUnconsumed: Date | null;
};

export async function queueProgress(db: Executor): Promise<QueueProgress> {
  const watermark = await readWatermark(db, INGEST_QUEUE_KEY);
  const after = watermark ? new Date(watermark.lastEnqueuedAt.getTime() + ENQUEUE_GRACE_MS) : null;
  return { watermark, oldestUnconsumed: await oldestDeliveryReceivedAfter(db, after) };
}

function wholeSeconds(laterMs: number, earlierMs: number): number {
  return Math.max(0, Math.floor((laterMs - earlierMs) / MS_PER_SECOND));
}

function progressIndicator(progress: QueueProgress, nowMs: number): HealthIndicator {
  const { watermark, oldestUnconsumed } = progress;
  if (!watermark && !oldestUnconsumed) {
    return { name: 'queue', status: 'ok', detail: 'no messages consumed yet' };
  }
  const lag = watermark
    ? wholeSeconds(watermark.lastConsumedAt.getTime(), watermark.lastEnqueuedAt.getTime())
    : 0;
  const waited = oldestUnconsumed ? wholeSeconds(nowMs, oldestUnconsumed.getTime()) : 0;
  const parts = [
    watermark ? `consumer lag ${lag} s` : 'nothing consumed yet',
    ...(oldestUnconsumed ? [`oldest unconsumed delivery ${waited} s`] : []),
  ];
  return { name: 'queue', status: lagStatus(Math.max(lag, waited)), detail: parts.join(', ') };
}

async function queueIndicator(
  env: Bindings,
  handle: DatabaseHandle | null,
  probe: Probe,
): Promise<HealthIndicator> {
  if (!env.INGEST_DLQ || !handle) {
    return { name: 'queue', status: 'not_configured', detail: 'no queue binding' };
  }
  try {
    const progress = await withTimeout(queueProgress(handle.db), probe.timers);
    return progressIndicator(progress, probe.clock());
  } catch {
    return { name: 'queue', status: 'red', detail: 'queue progress unreadable' };
  }
}

function secretsIndicators(env: Bindings): HealthIndicator[] {
  if (env.SECRET_SOURCES === undefined) return [];
  return [{ name: 'secrets', ...secretsHealth(env.SECRET_SOURCES) }];
}

export function overallStatus(indicators: readonly HealthIndicator[]): OverallStatus {
  if (indicators.some((indicator) => indicator.status === 'red')) return 'red';
  if (indicators.some((indicator) => indicator.status === 'amber')) return 'amber';
  return 'ok';
}

export async function healthReport(
  env: Bindings,
  handle: DatabaseHandle | null,
  probe: Probe,
): Promise<HealthReport> {
  const commit = commitOf(env);
  const kernel = handle ? platformKernel(handle) : null;
  const [database, queue, liveHub, comms] = await Promise.all([
    databaseIndicator(handle, probe),
    queueIndicator(env, handle, probe),
    probe.hubHealth(env, kernel, probe.timers),
    commsIndicators(env, handle, {
      at: new Date(probe.clock()),
      within: (work) => withTimeout(work, probe.timers),
    }),
  ]);
  const indicators = [
    commitIndicator(commit),
    database,
    queue,
    liveHub,
    ...secretsIndicators(env),
    ...comms,
  ];
  return { status: overallStatus(indicators), commit, indicators };
}
