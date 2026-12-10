import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Bindings } from '../env.ts';
import worker from '../index.ts';
import { sweepGitHubJob } from './github-sweep.ts';
import type { CronDeps } from './job.ts';
import { minuteJob } from './minute.ts';
import {
  cronJobs,
  GITHUB_SWEEP_CRON,
  MINUTE_CRON,
  WORKSPACE_SUSPENSIONS_CRON,
} from './registry.ts';
import { workspaceSuspensionsJob } from './workspace-suspensions.ts';
import { runScheduled } from './scheduled.ts';
import { directMessagesOf } from '../assistants/direct-messages.ts';

type Line = Record<string, unknown>;

const database: Bindings = { HYPERDRIVE: { connectionString: 'postgres://cron@127.0.0.1:1/none' } };

function controller(cron: string): ScheduledController {
  return { cron, scheduledTime: Date.UTC(2026, 9, 3, 3, 17), noRetry: () => undefined };
}

function logged(spy: { mock: { calls: unknown[][] } }): Line[] {
  return spy.mock.calls.map(([line]) => JSON.parse(String(line)) as Line);
}

function recordingDeps(): { readonly deps: CronDeps; readonly lines: Line[]; sent: number } {
  const lines: Line[] = [];
  const state = {
    lines,
    sent: 0,
    deps: {
      now: () => new Date('2026-10-03T03:17:00.000Z'),
      fetch: () => {
        state.sent += 1;
        return Promise.resolve(new Response(null, { status: 500 }));
      },
      sink: (line: string) => lines.push(JSON.parse(line) as Line),
      newId: () => '00000000-0000-4000-8000-000000000001',
      commit: 'c',
      engines: { fetch: () => Promise.reject(new Error('no spend is read')) },
      directMessages: directMessagesOf,
    },
  };
  return state;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GH-2 the sweep is registered as a nightly cron', () => {
  it('registers exactly the nightly cron, the minute cron and the hourly cron', () => {
    expect([...cronJobs.keys()]).toEqual([
      GITHUB_SWEEP_CRON,
      MINUTE_CRON,
      WORKSPACE_SUSPENSIONS_CRON,
    ]);
  });

  it('logs database_not_configured once from the minute job when there is no database', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runScheduled(controller(MINUTE_CRON), {});
    expect(logged(spy)).toEqual([
      expect.objectContaining({
        outcome: 'database_not_configured',
        principal: 'agent:system',
        route: 'cron minute',
      }),
    ]);
  });

  it('exports the scheduled handler from the worker entry', () => {
    expect(worker.scheduled).toBe(runScheduled);
  });

  it('logs github_not_configured and sends no request without the GitHub secrets', async () => {
    const recording = recordingDeps();
    await sweepGitHubJob(database, recording.deps);
    expect(recording.lines).toEqual([
      expect.objectContaining({ outcome: 'github_not_configured', principal: 'agent:system' }),
    ]);
    expect(recording.sent).toBe(0);
  });

  it('logs unknown_cron for a cron nothing registered', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runScheduled(controller('0 0 * * *'), database);
    expect(logged(spy)).toEqual([
      expect.objectContaining({ outcome: 'unknown_cron', cron: '0 0 * * *' }),
    ]);
  });
});

describe('PA-20 the hourly cron', () => {
  it('PA-20 registers the Workspace suspension sweep once an hour, off the hour', () => {
    expect(WORKSPACE_SUSPENSIONS_CRON).toBe('41 * * * *');
    expect(cronJobs.get(WORKSPACE_SUSPENSIONS_CRON)).toBe(workspaceSuspensionsJob);
  });

  it('PA-20 logs database_not_configured from the hourly job when there is no database', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runScheduled(controller(WORKSPACE_SUSPENSIONS_CRON), {});
    expect(logged(spy)).toEqual([
      expect.objectContaining({
        outcome: 'database_not_configured',
        principal: 'agent:system',
        route: 'cron workspace suspensions',
      }),
    ]);
  });

  it('registers the minute job every minute', () => {
    expect(MINUTE_CRON).toBe('* * * * *');
    expect(cronJobs.get(MINUTE_CRON)).toBe(minuteJob);
  });
});

describe('#198 PA-12 PA-14 PA-15 the nightly cron', () => {
  it('#198 #254 PA-14 PA-15 runs the request retention, the sync retention, the PDF export expiry, the measure output expiry, the sweep, the assistant deletion, the assistant history retention, the proposal expiry and then the comms nightly, each logging database_not_configured as the system principal when there is no database', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runScheduled(controller(GITHUB_SWEEP_CRON), {});
    const skipped = { outcome: 'database_not_configured', principal: 'agent:system' };
    expect(logged(spy)).toEqual([
      expect.objectContaining({ ...skipped, route: 'cron request retention' }),
      expect.objectContaining({ ...skipped, route: 'cron sync retention' }),
      expect.objectContaining({ ...skipped, route: 'cron pdf export expiry' }),
      expect.objectContaining({ ...skipped, route: 'cron measure output expiry' }),
      expect.objectContaining({ ...skipped, route: 'cron github sweep' }),
      expect.objectContaining({ ...skipped, route: 'cron assistant deletion' }),
      expect.objectContaining({ ...skipped, route: 'cron assistant retention' }),
      expect.objectContaining({ ...skipped, route: 'cron assistant proposal expiry' }),
      expect.objectContaining({ ...skipped, route: 'cron comms nightly' }),
    ]);
  });
});
